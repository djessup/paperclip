import type {
  AdapterExecutionContext,
  AdapterExecutionResult,
} from "@paperclipai/adapter-utils";
import {
  asNumber,
  asString,
  asStringArray,
  buildPaperclipEnv,
  buildRuntimeToolsEnv,
  DEFAULT_PAPERCLIP_AGENT_PROMPT_TEMPLATE,
  ensureAbsoluteDirectory,
  ensureCommandResolvable,
  ensurePathInEnv,
  parseObject,
  redactEnvForLogs,
  renderTemplate,
  runChildProcess,
  sanitizeInheritedPaperclipEnv,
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
  agentIdentity?: Parameters<typeof buildPaperclipEnv>[1];
  runtimeTools?: Parameters<typeof buildRuntimeToolsEnv>[0];
  config: Record<string, unknown>;
  runId: string;
  context: Record<string, unknown>;
  authToken?: string;
}

export function buildCopilotExternalEnvironment(
  ctx: CopilotEnvironmentContext,
): Record<string, string> {
  const inherited = normalizeEnv(sanitizeInheritedPaperclipEnv(process.env));
  const configuredEnv = normalizeEnv(parseObject(ctx.config.env));

  const env = {
    ...inherited,
    ...buildPaperclipEnv(ctx.agent, ctx.agentIdentity),
    ...buildRuntimeToolsEnv(ctx.runtimeTools),
    ...configuredEnv,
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

  return normalizeEnv(ensurePathInEnv(env));
}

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
    DEFAULT_PAPERCLIP_AGENT_PROMPT_TEMPLATE,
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
  if (ctx.executionTarget && ctx.executionTarget.kind !== "local") {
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
  const env = buildCopilotExternalEnvironment(ctx);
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
      onSpawn: ctx.onSpawn,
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
        cacheWriteTokens: parsed.usage.cacheWriteTokens,
      }
    : undefined;

  return {
    exitCode: processResult.exitCode,
    signal: processResult.signal,
    timedOut: processResult.timedOut,
    errorMessage,
    usage,
    usageComplete: parsed.usage !== null,
    sessionId: activeSessionId,
    sessionParams,
    sessionDisplayId: activeSessionId,
    provider: "github_copilot",
    model: parsed.model ?? model,
    billingType: "unknown",
    costUsd: null,
    costStatus: "unpriced",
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
