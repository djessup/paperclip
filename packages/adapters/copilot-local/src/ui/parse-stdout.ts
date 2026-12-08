import type { TranscriptEntry } from "@paperclipai/adapter-utils";

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function eventData(event: Record<string, unknown>): Record<string, unknown> {
  return asRecord(event.data) ?? event;
}

export function parseCopilotStdoutLine(line: string, ts: string): TranscriptEntry[] {
  const event = asRecord(safeJsonParse(line));
  if (!event) {
    const text = line.trim();
    return text ? [{ kind: "stdout", ts, text }] : [];
  }

  const type = asString(event.type);
  const data = eventData(event);

  if (type === "session.start" || type === "session.resume") {
    const sessionId = asString(data.sessionId, asString(data.id, ""));
    if (!sessionId) return [{ kind: "system", ts, text: "Copilot session started" }];
    return [{
      kind: "init",
      ts,
      sessionId,
      model: asString(data.selectedModel, asString(data.model, "unknown")) || "unknown",
    }];
  }

  if (type === "assistant.intent") {
    const text = asString(data.intent).trim();
    return text ? [{ kind: "system", ts, text }] : [];
  }

  if (type === "assistant.reasoning_delta") {
    const text = asString(data.deltaContent);
    return text ? [{ kind: "thinking", ts, text, delta: true }] : [];
  }

  if (type === "assistant.reasoning") {
    const text = asString(data.content);
    return text ? [{ kind: "thinking", ts, text }] : [];
  }

  if (type === "assistant.message_delta") {
    const text = asString(data.deltaContent);
    return text ? [{ kind: "assistant", ts, text, delta: true }] : [];
  }

  if (type === "assistant.message") {
    if (event.agentId) return [];
    const text = asString(data.content);
    return text ? [{ kind: "assistant", ts, text }] : [];
  }

  if (type === "tool.execution_start") {
    return [{
      kind: "tool_call",
      ts,
      name: asString(data.toolName, "tool"),
      toolUseId: asString(data.toolCallId) || undefined,
      input: data.arguments,
    }];
  }

  if (type === "tool.execution_complete") {
    const toolUseId = asString(data.toolCallId);
    if (!toolUseId) return [{ kind: "stdout", ts, text: line }];
    const result = data.result;
    const content =
      typeof result === "string"
        ? result
        : result === undefined
          ? asString(data.error)
          : JSON.stringify(result);
    return [{
      kind: "tool_result",
      ts,
        toolUseId,
      toolName: asString(data.toolName) || undefined,
      content,
      isError: data.success === false || Boolean(data.error),
    }];
  }

  if (type === "assistant.usage") {
    const inputTokens = asNumber(data.inputTokens);
    const outputTokens = asNumber(data.outputTokens);
    const cachedTokens = asNumber(data.cacheReadTokens);
    if (inputTokens === 0 && outputTokens === 0 && cachedTokens === 0) return [];
    return [{
      kind: "result",
      ts,
      text: "Copilot usage",
      inputTokens: Math.max(0, inputTokens - cachedTokens) + asNumber(data.cacheWriteTokens),
      outputTokens,
      cachedTokens,
      costUsd: 0,
      subtype: "usage",
      isError: false,
      errors: [],
    }];
  }

  if (type === "session.error" || type === "assistant.error" || type === "error") {
    const text = asString(data.message, "Copilot CLI error");
    return [{ kind: "stderr", ts, text }];
  }

  if (type === "assistant.turn_start") return [{ kind: "system", ts, text: "turn started" }];
  if (type === "assistant.turn_end") return [{ kind: "system", ts, text: "turn completed" }];
  if (type === "session.idle") return [{ kind: "system", ts, text: "session idle" }];
  return [{ kind: "stdout", ts, text: line }];
}
