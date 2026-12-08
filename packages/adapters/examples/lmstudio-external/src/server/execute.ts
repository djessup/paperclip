import type {
  AdapterExecutionContext,
  AdapterExecutionResult,
  AdapterRuntimeMcpServer,
} from "@paperclipai/adapter-utils";
import {
  asNumber,
  asString,
  joinPromptSections,
  parseObject,
  renderTemplate,
  DEFAULT_PAPERCLIP_AGENT_PROMPT_TEMPLATE,
  DEFAULT_PAPERCLIP_CONVERSATION_PROMPT_TEMPLATE,
} from "@paperclipai/adapter-utils/server-utils";
import { DEFAULT_LMSTUDIO_BASE_URL, DEFAULT_LMSTUDIO_TIMEOUT_SEC } from "../index.js";
import {
  lmStudioRequestHeaders,
  resolveLmStudioBaseUrl,
} from "./config.js";
import {
  isLmStudioUnknownSessionError,
  parseLmStudioEvent,
  readLmStudioChatResult,
  readLmStudioEventError,
  type LmStudioChatResult,
} from "./parse.js";

type LmStudioIntegration = {
  type: "ephemeral_mcp";
  server_label: string;
  server_url: string;
  allowed_tools?: string[];
  headers?: Record<string, string>;
};

type ChatAttempt = {
  result: LmStudioChatResult | null;
  errorMessage: string | null;
  errorCode: string | null;
  timedOut: boolean;
  unknownSession: boolean;
};

function normalizeEndpointForIdentity(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.origin}${url.pathname}`;
  } catch {
    return raw.split(/[?#]/, 1)[0] ?? raw;
  }
}

function buildMcpIdentity(ctx: AdapterExecutionContext): string {
  const servers = (ctx.runtimeMcp?.getServers() ?? [])
    .map((server) => ({
      name: server.name,
      connectionId: server.connectionId,
      endpoint: normalizeEndpointForIdentity(server.url),
    }))
    .sort((left, right) => left.connectionId.localeCompare(right.connectionId));
  const tools = ctx.runtimeTools
    ? {
        endpoint: normalizeEndpointForIdentity(ctx.runtimeTools.mcpEndpoint),
        tools: [...ctx.runtimeTools.tools],
      }
    : null;
  return JSON.stringify({ servers, tools });
}

function buildIntegrations(ctx: AdapterExecutionContext): LmStudioIntegration[] {
  const integrations: LmStudioIntegration[] = [];
  const servers: AdapterRuntimeMcpServer[] = ctx.runtimeMcp?.getServers() ?? [];
  for (const server of servers) {
    const token = server.token.trim();
    integrations.push({
      type: "ephemeral_mcp",
      server_label: server.name,
      server_url: server.url,
      ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
    });
  }

  if (ctx.runtimeTools) {
    integrations.push({
      type: "ephemeral_mcp",
      server_label: "paperclip-runtime",
      server_url: ctx.runtimeTools.mcpEndpoint,
      allowed_tools: [...ctx.runtimeTools.tools],
      headers: { Authorization: `Bearer ${ctx.runtimeTools.bearerToken}` },
    });
  }
  return integrations;
}

function validResponseId(value: unknown): string | null {
  const id = asString(value, "").trim();
  return /^resp_[A-Za-z0-9._-]+$/.test(id) ? id : null;
}

function resolveSignal(ctx: AdapterExecutionContext, timeoutSec: number): {
  signal?: AbortSignal;
  timeoutSignal?: AbortSignal;
} {
  const timeoutSignal = timeoutSec > 0 ? AbortSignal.timeout(Math.ceil(timeoutSec * 1_000)) : undefined;
  const signal =
    ctx.signal && timeoutSignal
      ? AbortSignal.any([ctx.signal, timeoutSignal])
      : ctx.signal ?? timeoutSignal;
  return { signal, timeoutSignal };
}

async function readSseStream(
  response: Response,
  onEvent: (event: Record<string, unknown>) => Promise<void>,
): Promise<void> {
  if (!response.body) throw new Error("LM Studio returned an empty streaming response.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const consumeFrame = async (frame: string): Promise<void> => {
    const data = frame
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data || data.trim() === "[DONE]") return;

    let value: unknown;
    try {
      value = JSON.parse(data);
    } catch {
      throw new Error("LM Studio returned an invalid streaming event.");
    }
    const event = parseLmStudioEvent(value);
    if (!event) throw new Error("LM Studio returned an empty streaming event.");
    await onEvent(event);
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: !done });
      if (done) buffer += decoder.decode();

      let separator = /\r?\n\r?\n/.exec(buffer);
      while (separator?.index !== undefined) {
        const frame = buffer.slice(0, separator.index);
        buffer = buffer.slice(separator.index + separator[0].length);
        await consumeFrame(frame);
        separator = /\r?\n\r?\n/.exec(buffer);
      }

      if (done) break;
    }
    if (buffer.trim()) await consumeFrame(buffer);
  } finally {
    reader.releaseLock();
  }
}

function errorResponse(response: Response, body: string): string {
  try {
    const parsed = parseObject(JSON.parse(body));
    const error = parseObject(parsed.error);
    const message = asString(error.message, "").trim() || asString(parsed.message, "").trim();
    if (message) return message;
  } catch {
    // Keep the status-only diagnostic below for non-JSON responses.
  }
  return `LM Studio returned HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}.`;
}

async function runAttempt(input: {
  ctx: AdapterExecutionContext;
  baseUrl: string;
  model: string;
  prompt: string;
  config: Record<string, unknown>;
  integrations: LmStudioIntegration[];
  previousResponseId: string | null;
  timeoutSec: number;
}): Promise<ChatAttempt> {
  const { ctx, baseUrl, model, prompt, config, integrations, previousResponseId, timeoutSec } = input;
  const { signal, timeoutSignal } = resolveSignal(ctx, timeoutSec);
  const body: Record<string, unknown> = {
    model,
    input: prompt,
    stream: true,
    store: true,
    ...(previousResponseId ? { previous_response_id: previousResponseId } : {}),
    ...(integrations.length > 0 ? { integrations } : {}),
  };
  const temperature = config.temperature;
  if (typeof temperature === "number" && Number.isFinite(temperature) && temperature >= 0 && temperature <= 1) {
    body.temperature = temperature;
  }
  const maxOutputTokens = asNumber(config.maxOutputTokens, 0);
  if (Number.isInteger(maxOutputTokens) && maxOutputTokens > 0) {
    body.max_output_tokens = maxOutputTokens;
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/v1/chat`, {
      method: "POST",
      headers: {
        ...lmStudioRequestHeaders(config),
        Accept: "text/event-stream",
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    const timedOut = timeoutSignal?.aborted === true;
    return {
      result: null,
      errorMessage: timedOut
        ? `LM Studio request timed out after ${timeoutSec} seconds.`
        : error instanceof Error
          ? `Could not connect to LM Studio: ${error.message}`
          : "Could not connect to LM Studio.",
      errorCode: timedOut ? "lmstudio_timeout" : "lmstudio_connection_failed",
      timedOut,
      unknownSession: false,
    };
  }

  if (!response.ok) {
    const bodyText = await response.text();
    const error = errorResponse(response, bodyText);
    return {
      result: null,
      errorMessage: error,
      errorCode: "lmstudio_http_error",
      timedOut: false,
      unknownSession: Boolean(previousResponseId && isLmStudioUnknownSessionError({ message: error })),
    };
  }

  let result: LmStudioChatResult | null = null;
  let errorMessage: string | null = null;
  let unknownSession = false;
  try {
    await readSseStream(response, async (event) => {
      await ctx.onLog("stdout", `${JSON.stringify(event)}\n`);
      if (event.type === "error") {
        errorMessage = readLmStudioEventError(event) ?? "LM Studio reported an error.";
        unknownSession ||= Boolean(previousResponseId && isLmStudioUnknownSessionError(event.error));
      }
      const completed = readLmStudioChatResult(event);
      if (completed) result = completed;
    });
  } catch (error) {
    const timedOut = timeoutSignal?.aborted === true;
    const message = timedOut
      ? `LM Studio request timed out after ${timeoutSec} seconds.`
      : error instanceof Error
        ? error.message
        : "LM Studio returned an invalid streaming response.";
    return {
      result,
      errorMessage: message,
      errorCode: timedOut ? "lmstudio_timeout" : "lmstudio_stream_error",
      timedOut,
      unknownSession,
    };
  }

  if (!result && !errorMessage) {
    errorMessage = "LM Studio ended the stream without a final chat result.";
  }
  return {
    result,
    errorMessage,
    errorCode: errorMessage ? "lmstudio_response_error" : null,
    timedOut: false,
    unknownSession,
  };
}

function failedResult(
  errorMessage: string,
  errorCode: string,
  timedOut = false,
  clearSession = false,
): AdapterExecutionResult {
  const errorFamily =
    ["lmstudio_base_url_invalid", "lmstudio_model_missing", "lmstudio_timeout_invalid"].includes(errorCode)
      ? "configuration"
      : "transient_upstream";
  return {
    exitCode: timedOut ? 124 : 1,
    signal: null,
    timedOut,
    errorMessage,
    errorCode,
    errorFamily,
    provider: "lmstudio",
    ...(clearSession ? { clearSession: true } : {}),
    summary: errorMessage,
  };
}

export async function execute(ctx: AdapterExecutionContext): Promise<AdapterExecutionResult> {
  const { agent, runtime, config, context, runId } = ctx;
  let baseUrl: string;
  try {
    baseUrl = resolveLmStudioBaseUrl(config);
  } catch (error) {
    return failedResult(
      error instanceof Error ? error.message : "LM Studio base URL is invalid.",
      "lmstudio_base_url_invalid",
    );
  }

  const model = asString(config.model, "").trim();
  if (!model) {
    return failedResult("Select an LM Studio model before starting a run.", "lmstudio_model_missing");
  }

  const timeoutSec = asNumber(config.timeoutSec, DEFAULT_LMSTUDIO_TIMEOUT_SEC);
  if (timeoutSec < 0 || timeoutSec > 86_400) {
    return failedResult("LM Studio timeout must be between 0 and 86400 seconds.", "lmstudio_timeout_invalid");
  }

  const template = asString(
    config.promptTemplate,
    context.conversationMode === true
      ? DEFAULT_PAPERCLIP_CONVERSATION_PROMPT_TEMPLATE
      : DEFAULT_PAPERCLIP_AGENT_PROMPT_TEMPLATE,
  );
  const templateData = {
    agentId: agent.id,
    companyId: agent.companyId,
    runId,
    company: { id: agent.companyId },
    agent,
    run: { id: runId, source: "on_demand" },
    context,
  };
  const integrationGuidance = asString(ctx.runtimeTools?.guidance, "").trim();
  const prompt = joinPromptSections([
    renderTemplate(template, templateData),
    integrationGuidance,
  ]);
  const integrations = buildIntegrations(ctx);
  const mcpIdentity = buildMcpIdentity(ctx);
  const saved = parseObject(runtime.sessionParams);
  const savedResponseId = validResponseId(saved.responseId ?? saved.response_id);
  const canResume =
    Boolean(savedResponseId) &&
    asString(saved.baseUrl, "") === baseUrl &&
    asString(saved.model, "") === model &&
    asString(saved.mcpIdentity, "") === mcpIdentity;

  await ctx.onMeta?.({
    adapterType: "lmstudio_local",
    command: `${baseUrl}/api/v1/chat`,
    commandArgs: ["POST", `model=${model}`],
    prompt,
  });

  await ctx.onCancellationReady?.();
  if (ctx.signal?.aborted) {
    return failedResult("LM Studio request was cancelled before it started.", "lmstudio_cancelled");
  }
  await ctx.onDispatch?.();

  const attemptInput = {
    ctx,
    baseUrl,
    model,
    prompt,
    config,
    integrations,
    timeoutSec,
  };
  let attempt = await runAttempt({
    ...attemptInput,
    previousResponseId: canResume ? savedResponseId : null,
  });
  let retriedFresh = false;
  if (attempt.unknownSession && canResume) {
    retriedFresh = true;
    attempt = await runAttempt({
      ...attemptInput,
      previousResponseId: null,
    });
  }

  if (attempt.errorMessage || !attempt.result) {
    const hasStaleSession = Boolean(runtime.sessionId || Object.keys(saved).length > 0);
    return failedResult(
      attempt.errorMessage ?? "LM Studio did not return a chat result.",
      attempt.errorCode ?? "lmstudio_response_error",
      attempt.timedOut,
      hasStaleSession && (!canResume || retriedFresh),
    );
  }

  const result = attempt.result;
  const responseId = validResponseId(result.responseId);
  const resolvedModel = result.modelInstanceId || model;
  const sessionParams = responseId
    ? { responseId, baseUrl, model, mcpIdentity }
    : null;
  return {
    exitCode: 0,
    signal: null,
    timedOut: false,
    provider: "lmstudio",
    biller: "lmstudio",
    billingType: "unknown",
    model: resolvedModel,
    ...(result.hasUsage
      ? {
          usage: {
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
          },
          usageComplete: true,
          usageBasis: "per_run" as const,
        }
      : { usageComplete: false }),
    costStatus: "unpriced",
    ...(result.summary ? { summary: result.summary } : {}),
    sessionParams,
    sessionDisplayId: responseId,
    ...(runtime.sessionId && !responseId ? { clearSession: true } : {}),
  };
}
