import type {
  AdapterExecutionContext,
  AdapterExecutionResult,
} from "@paperclipai/adapter-utils";
import {
  asNumber,
  asString,
  asStringArray,
  buildPaperclipEnv,
  ensureAbsoluteDirectory,
  ensureCommandResolvable,
  ensurePathInEnv,
  parseObject,
  redactEnvForLogs,
  renderTemplate,
  runChildProcess,
} from "@paperclipai/adapter-utils/server-utils";
import {
  isCopilotUnknownSessionError,
  normalizeCopilotSessionId,
  parseCopilotJsonl,
} from "./parse.js";
import { ensureCopilotSkillsInjected } from "./skills.js";

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function normalizeEnv(input: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(input).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

const INHERITED_PAPERCLIP_ENV_ALLOWLIST = new Set([
  "PAPERCLIP_RUNTIME_API_URL",
  "PAPERCLIP_LISTEN_HOST",
  "PAPERCLIP_LISTEN_PORT",
]);
const AGENT_IDENTITY_ENV_KEYS = new Set([
  "PAPERCLIP_AGENT_KEY_ID",
  "PAPERCLIP_AGENT_PUBLIC_KEY",
  "PAPERCLIP_AGENT_PRIVATE_KEY",
]);

function filterConfiguredEnv(input: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(normalizeEnv(input)).filter(([key]) =>
      key !== "PAPERCLIP_API_KEY" &&
      key !== "PAPERCLIP_WAKE_PAYLOAD_JSON" &&
      !AGENT_IDENTITY_ENV_KEYS.has(key.toUpperCase())
    ),
  );
}

// adapter-utils@0.3.1 inherits process.env without filtering Paperclip state.
function maskInheritedPaperclipEnv(): Record<string, string> {
  const overrides: Record<string, string> = {};
  for (const key of Object.keys(process.env)) {
    const normalizedKey = key.toUpperCase();
    if (
      normalizedKey === "PAPERCLIPAI_CMD" ||
      AGENT_IDENTITY_ENV_KEYS.has(normalizedKey) ||
      (key.startsWith("PAPERCLIP_") && !INHERITED_PAPERCLIP_ENV_ALLOWLIST.has(key))
    ) {
      overrides[key] = "";
    }
  }
  return overrides;
}

interface CopilotRuntimeTools {
  mcpEndpoint: string;
  bearerToken: string;
  expiresAt: string;
  rest: {
    connectionsSearch: string;
    connectionRequest: string;
  };
  tools: string[];
  guidance: string;
}

function buildCopilotRuntimeToolsEnv(
  access: CopilotRuntimeTools | null | undefined,
): Record<string, string> {
  if (!access) return {};
  return {
    PAPERCLIP_RUNTIME_TOOLS_MCP_URL: access.mcpEndpoint,
    PAPERCLIP_RUNTIME_TOOLS_TOKEN: access.bearerToken,
    PAPERCLIP_RUNTIME_TOOLS_EXPIRES_AT: access.expiresAt,
    PAPERCLIP_RUNTIME_TOOLS_CONNECTIONS_SEARCH_URL: access.rest.connectionsSearch,
    PAPERCLIP_RUNTIME_TOOLS_CONNECTION_REQUEST_URL: access.rest.connectionRequest,
    PAPERCLIP_RUNTIME_TOOLS_AVAILABLE: access.tools.join(","),
    PAPERCLIP_RUNTIME_TOOLS_GUIDANCE: access.guidance,
  };
}

function readSession(raw: unknown): { sessionId: string; cwd: string } | null {
  const params = parseObject(raw);
  const sessionId =
    normalizeCopilotSessionId(params.sessionId) ??
    normalizeCopilotSessionId(params.session_id);
  if (!sessionId) return null;
  return { sessionId, cwd: nonEmptyString(params.cwd) ?? "" };
}

interface CopilotEnvironmentContext {
  agent: { id: string; companyId: string };
  runtimeTools?: CopilotRuntimeTools | null;
  config: Record<string, unknown>;
  runId: string;
  context: Record<string, unknown>;
  authToken?: string;
}

interface CopilotExecutionContext extends AdapterExecutionContext {
  executionTarget?: { kind: string } | null;
  runtimeTools?: CopilotRuntimeTools | null;
}

export function buildCopilotExternalEnvironment(
  ctx: CopilotEnvironmentContext,
): Record<string, string> {
  const configuredEnv = filterConfiguredEnv(parseObject(ctx.config.env));

  const env = {
    ...maskInheritedPaperclipEnv(),
    ...configuredEnv,
    ...buildPaperclipEnv(ctx.agent),
    ...buildCopilotRuntimeToolsEnv(ctx.runtimeTools),
  };
  for (const key of ["COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"]) {
    if (!Object.hasOwn(configuredEnv, key)) env[key] = "";
  }
  env.PAPERCLIP_RUN_ID = ctx.runId;

  const taskId = nonEmptyString(ctx.context.taskId) ?? nonEmptyString(ctx.context.issueId);
  const wakeReason = nonEmptyString(ctx.context.wakeReason);
  const wakeCommentId =
    nonEmptyString(ctx.context.wakeCommentId) ?? nonEmptyString(ctx.context.commentId);
  const approvalId = nonEmptyString(ctx.context.approvalId);
  const approvalStatus = nonEmptyString(ctx.context.approvalStatus);
  const issueIds = Array.isArray(ctx.context.issueIds)
    ? ctx.context.issueIds.filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    : [];
  if (taskId) env.PAPERCLIP_TASK_ID = taskId;
  if (wakeReason) env.PAPERCLIP_WAKE_REASON = wakeReason;
  if (wakeCommentId) env.PAPERCLIP_WAKE_COMMENT_ID = wakeCommentId;
  if (approvalId) env.PAPERCLIP_APPROVAL_ID = approvalId;
  if (approvalStatus) env.PAPERCLIP_APPROVAL_STATUS = approvalStatus;
  if (issueIds.length > 0) env.PAPERCLIP_LINKED_ISSUE_IDS = issueIds.join(",");
  if (ctx.authToken && !env.PAPERCLIP_API_KEY) env.PAPERCLIP_API_KEY = ctx.authToken;

  const inheritedPath = {
    ...(typeof process.env.PATH === "string" ? { PATH: process.env.PATH } : {}),
    ...(typeof process.env.Path === "string" ? { Path: process.env.Path } : {}),
  };
  return normalizeEnv(ensurePathInEnv({ ...inheritedPath, ...env }));
}

const DEFAULT_COPILOT_PROMPT_TEMPLATE = [
  "You are agent {{agent.id}} ({{agent.name}}).",
  "",
  "Connection tools:",
  "- Storing a company or personal credential in Paperclip Secrets is distinct from connecting an external service. Use `search_api` to discover secret metadata and secure human-entry guidance; do not require an external provider choice merely to store an already-requested credential. Values stay in the human's secure entry surface, never in comments; personal values belong to the signed-in person.",
  "- When the user asks to connect a service, call `connections_search` before any service tool, even if already installed. Also search when a task needs a service and usable access is uncertain. Search by its name or capability and follow the returned `instruction`.",
  "- Distinguish tool, chat/channel, and AI account purposes. Use `search_api` and `call_api` for authorized connection configuration requested by the user. Standard agents can manage connections under their responsible user's authority; inspect the returned capabilities and respect explicit restrictions. Reuse saved accounts and setup drafts.",
  "- Suggest a relevant connection when it would help the task and usable access is missing. Respect recorded declines and provider choices. Ask only for missing decisions, consent, credentials, or authority; never ask for credentials in comments. Hand off the exact required human action at the saved setup link, then inspect status and continue through the API.",
  "- If a tool call is blocked by Off/Ask first or missing installation access, use `connection_request` with the saved connectionId and required toolNames. Do not silently relax policy to work around a failed call. You may perform an access-policy change explicitly requested by the user when authorized; never approve your own governed action or change your own principal permissions.",
  "- A connection or access request card is addressed to one person. Only that person can complete or decline it; another member, and you, cannot finish it for them. When someone else offers to, say whose action it is waiting on and point to the request instead of encouraging them.",
  "- Report saved, authenticated, usable, and verified as separate states. A saved connection is not proof of successful authentication or a verified provider action.",
  "- When waiting for user action, finish independent work, then yield without retrying or polling. On continuation, follow the recorded outcome and use the installed connection.",
  "- Do not use connection tools for arbitrary MCP URLs or unrelated work.",
].join("\n");

function buildArgs(input: {
  prompt: string;
  model: string;
  allowedTools: string[];
  sessionId: string | null;
  secretEnvNames: string[];
}): string[] {
  const args = [
    "--output-format",
    "json",
    "--model",
    input.model,
    "--no-ask-user",
    "--no-auto-update",
    "--sync-session=off",
  ];
  if (input.allowedTools.length > 0) {
    args.push("--allow-tool", input.allowedTools.join(","));
  }
  if (input.secretEnvNames.length > 0) {
    args.push("--secret-env-vars", input.secretEnvNames.join(","));
  }
  if (input.sessionId) args.push("--resume", input.sessionId);
  args.push("-p", input.prompt);
  return args;
}

function getPrompt(ctx: AdapterExecutionContext): string {
  const template = asString(
    ctx.config.promptTemplate,
    DEFAULT_COPILOT_PROMPT_TEMPLATE,
  );
  const run = parseObject(ctx.context.run);
  const company = parseObject(ctx.context.company);
  const prompt = renderTemplate(template, {
    agentId: ctx.agent.id,
    companyId: ctx.agent.companyId,
    runId: ctx.runId,
    company,
    agent: ctx.agent,
    run: Object.keys(run).length > 0 ? run : { id: ctx.runId },
    context: ctx.context,
  });
  return prompt;
}

function getErrorMessage(
  result: Awaited<ReturnType<typeof runChildProcess>>,
  parsedErrors: string[],
): string | null {
  if (result.timedOut) return "Copilot CLI run timed out.";
  if (parsedErrors.length > 0) return parsedErrors[0] ?? null;
  if ((result.exitCode ?? 0) === 0) return null;
  const firstStderrLine = result.stderr.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  return firstStderrLine ?? `Copilot CLI exited with code ${result.exitCode ?? "unknown"}.`;
}

export async function execute(ctx: AdapterExecutionContext): Promise<AdapterExecutionResult> {
  const extendedContext = ctx as CopilotExecutionContext;
  if (extendedContext.executionTarget && extendedContext.executionTarget.kind !== "local") {
    const errorMessage = "copilot_cli_external runs on the Paperclip host and does not support remote execution targets.";
    await ctx.onLog("stderr", `${errorMessage}\n`);
    return {
      exitCode: 1,
      signal: null,
      timedOut: false,
      errorMessage,
      provider: "github_copilot",
      model: asString(ctx.config.model, "auto"),
    };
  }

  const command = asString(ctx.config.command, "copilot").trim() || "copilot";
  const workspace = parseObject(ctx.context.paperclipWorkspace);
  const cwd =
    nonEmptyString(workspace.cwd) ??
    nonEmptyString(ctx.config.cwd) ??
    process.cwd();
  const model = asString(ctx.config.model, "").trim() || "auto";
  const allowedTools = asStringArray(ctx.config.allowedTools)
    .map((tool) => tool.trim())
    .filter(Boolean);
  const prompt = getPrompt(ctx);
  const env = buildCopilotExternalEnvironment({
    ...ctx,
    runtimeTools: extendedContext.runtimeTools,
  });
  const timeoutSec = Math.max(0, asNumber(ctx.config.timeoutSec, 0));
  const graceSec = Math.max(0, asNumber(ctx.config.graceSec, 15));
  const secretEnvNames = Object.keys(env).filter(
    (key) => env[key] && /(key|token|secret|password|authorization|cookie)/i.test(key),
  );

  try {
    await ensureAbsoluteDirectory(cwd);
    await ensureCommandResolvable(command, cwd, env);
    await ensureCopilotSkillsInjected(ctx.config);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    await ctx.onLog("stderr", `${errorMessage}\n`);
    return {
      exitCode: 1,
      signal: null,
      timedOut: false,
      errorMessage,
      provider: "github_copilot",
      model,
    };
  }

  const runtimeSession =
    readSession(ctx.runtime.sessionParams) ??
    (nonEmptyString(ctx.runtime.sessionId)
      ? { sessionId: nonEmptyString(ctx.runtime.sessionId)!, cwd: "" }
      : null);
  const canResume =
    Boolean(runtimeSession) &&
    (!runtimeSession?.cwd || runtimeSession.cwd === cwd);
  let clearSession = Boolean(runtimeSession && !canResume);
  if (runtimeSession && !canResume) {
    await ctx.onLog(
      "stderr",
      `[paperclip] Copilot session "${runtimeSession.sessionId}" belongs to a different working directory; starting a new session.\n`,
    );
  }

  const runAttempt = async (sessionId: string | null) => {
    const args = buildArgs({
      prompt,
      model,
      allowedTools,
      sessionId,
      secretEnvNames,
    });
    await ctx.onMeta?.({
      adapterType: "copilot_cli_external",
      command,
      cwd,
      commandArgs: args,
      env: redactEnvForLogs(env),
      prompt,
      context: ctx.context,
    });
    return runChildProcess(ctx.runId, command, args, {
      cwd,
      env,
      timeoutSec,
      graceSec,
      onLog: ctx.onLog,
    });
  };

  let processResult;
  try {
    processResult = await runAttempt(canResume ? runtimeSession?.sessionId ?? null : null);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    await ctx.onLog("stderr", `Could not start Copilot CLI: ${errorMessage}\n`);
    return {
      exitCode: 1,
      signal: null,
      timedOut: false,
      errorMessage: `Could not start Copilot CLI: ${errorMessage}`,
      provider: "github_copilot",
      model,
    };
  }

  let parsed = parseCopilotJsonl(processResult.stdout);
  const attemptedSessionId = canResume ? runtimeSession?.sessionId ?? null : null;
  if (
    attemptedSessionId &&
    !processResult.timedOut &&
    (processResult.exitCode ?? 0) !== 0 &&
    isCopilotUnknownSessionError(processResult.stdout, processResult.stderr)
  ) {
    await ctx.onLog(
      "stderr",
      `[paperclip] Copilot session "${attemptedSessionId}" is unavailable; retrying with a fresh session.\n`,
    );
    clearSession = true;
    processResult = await runAttempt(null);
    parsed = parseCopilotJsonl(processResult.stdout);
  }

  const errorMessage = getErrorMessage(processResult, parsed.errors);
  const activeSessionId = parsed.sessionId ?? (canResume ? runtimeSession?.sessionId ?? null : null);
  const sessionParams =
    activeSessionId
      ? { sessionId: activeSessionId, cwd }
      : clearSession
        ? null
        : ctx.runtime.sessionParams;
  const usage = parsed.usage
    ? {
        inputTokens: parsed.usage.inputTokens,
        outputTokens: parsed.usage.outputTokens,
        cachedInputTokens: parsed.usage.cachedInputTokens,
      }
    : undefined;

  return {
    exitCode: processResult.exitCode,
    signal: processResult.signal,
    timedOut: processResult.timedOut,
    errorMessage,
    usage,
    sessionId: activeSessionId,
    sessionParams,
    sessionDisplayId: activeSessionId,
    provider: "github_copilot",
    model: parsed.model ?? model,
    billingType: "unknown",
    costUsd: null,
    summary: parsed.summary,
    resultJson: {
      sessionId: activeSessionId,
      model: parsed.model ?? model,
      errors: parsed.errors,
      usageReported: parsed.usage !== null,
    },
    clearSession,
  };
}
