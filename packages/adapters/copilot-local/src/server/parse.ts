import { asNumber, asString, parseJson } from "@paperclipai/adapter-utils/server-utils";

export interface ParsedCopilotOutput {
  sessionId: string | null;
  model: string | null;
  summary: string | null;
  errors: string[];
  usage: {
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens: number;
    cacheWriteTokens: number;
  } | null;
}

export function normalizeCopilotSessionId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const sessionId = value.trim();
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(sessionId) ? sessionId : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export function parseCopilotJsonl(stdout: string): ParsedCopilotOutput {
  let sessionId: string | null = null;
  let model: string | null = null;
  let summary: string | null = null;
  const errors: string[] = [];
  let usage: ParsedCopilotOutput["usage"] = null;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const event = parseJson(line);
    if (!event) continue;

    const type = asString(event.type, "");
    const data = asRecord(event.data) ?? event;
    const eventModel = asString(data.model, "").trim();
    if (eventModel) model = eventModel;

    if (type === "session.start" || type === "session.resume") {
      sessionId =
        normalizeCopilotSessionId(data.sessionId) ||
        normalizeCopilotSessionId(data.id) ||
        normalizeCopilotSessionId(event.sessionId) ||
        sessionId;
      model =
        asString(data.selectedModel, "").trim() ||
        asString(data.model, "").trim() ||
        model;
      continue;
    }

    if (type === "assistant.message" && !event.agentId) {
      const content = asString(data.content, "").trim();
      if (content) summary = content;
      continue;
    }

    if (type === "assistant.usage") {
      const inputTokens = Math.max(0, asNumber(data.inputTokens, 0));
      const cachedInputTokens = Math.max(0, asNumber(data.cacheReadTokens, 0));
      const cacheWriteTokens = Math.max(0, asNumber(data.cacheWriteTokens, 0));
      usage ??= {
        inputTokens: 0,
        outputTokens: 0,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
      };
      usage.inputTokens += Math.max(0, inputTokens - cachedInputTokens) + cacheWriteTokens;
      usage.outputTokens += Math.max(0, asNumber(data.outputTokens, 0));
      usage.cachedInputTokens += cachedInputTokens;
      usage.cacheWriteTokens += cacheWriteTokens;
      continue;
    }

    if (type === "session.error" || type === "assistant.error" || type === "error") {
      const message =
        asString(data.message, "").trim() ||
        asString(asRecord(data.error)?.message, "").trim();
      if (message && !errors.includes(message)) errors.push(message);
    }
  }

  return { sessionId, model, summary, errors, usage };
}

export function isCopilotUnknownSessionError(stdout: string, stderr: string): boolean {
  return /unknown\s+session|session\s+(?:was\s+)?not\s+found|could not find.{0,40}session/i.test(
    `${stdout}\n${stderr}`,
  );
}
