import type { TranscriptEntry } from "@paperclipai/adapter-utils";

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function parseLmStudioStdoutLine(line: string, ts: string): TranscriptEntry[] {
  let parsed: Record<string, unknown>;
  try {
    parsed = asRecord(JSON.parse(line));
  } catch {
    return [{ kind: "stdout", ts, text: line }];
  }

  const type = asString(parsed.type);
  if (type === "chat.start") {
    return [{
      kind: "system",
      ts,
      text: `LM Studio chat started with ${asString(parsed.model_instance_id, "the selected model")}.`,
    }];
  }
  if (type === "message.delta") {
    const text = asString(parsed.content);
    return text ? [{ kind: "assistant", ts, text, delta: true }] : [];
  }
  if (type === "reasoning.delta") {
    const text = asString(parsed.content);
    return text ? [{ kind: "thinking", ts, text, delta: true }] : [];
  }
  if (type === "tool_call.start" || type === "tool_call.arguments") {
    const name = asString(parsed.tool, "tool");
    return [{
      kind: "tool_call",
      ts,
      name,
      input: parsed.arguments ?? {},
      toolUseId: `lmstudio:${name}`,
    }];
  }
  if (type === "tool_call.success" || type === "tool_call.failure") {
    const name = asString(parsed.tool, "tool");
    return [{
      kind: "tool_result",
      ts,
      toolUseId: `lmstudio:${name}`,
      toolName: name,
      content: type === "tool_call.success"
        ? asString(parsed.output, "")
        : asString(asRecord(parsed.error).message, asString(parsed.reason, "Tool call failed.")),
      isError: type === "tool_call.failure",
    }];
  }
  if (type === "error") {
    const message = asString(asRecord(parsed.error).message, asString(parsed.message, "LM Studio reported an error."));
    return [{ kind: "stderr", ts, text: message }];
  }
  if (type === "chat.end") {
    const result = asRecord(parsed.result);
    const output = Array.isArray(result.output) ? result.output : [];
    const text = output
      .map(asRecord)
      .filter((entry) => entry.type === "message")
      .map((entry) => asString(entry.content).trim())
      .filter(Boolean)
      .join("\n\n");
    const stats = asRecord(result.stats);
    return [{
      kind: "result",
      ts,
      text,
      inputTokens: asNumber(stats.input_tokens),
      outputTokens: asNumber(stats.total_output_tokens),
      cachedTokens: 0,
      costUsd: 0,
      subtype: "success",
      isError: false,
      errors: [],
    }];
  }
  if (
    type === "model_load.start" ||
    type === "model_load.progress" ||
    type === "model_load.end" ||
    type === "prompt_processing.start" ||
    type === "prompt_processing.progress" ||
    type === "prompt_processing.end"
  ) {
    return [{
      kind: "system",
      ts,
      text: type.replaceAll(".", " "),
    }];
  }
  return [{ kind: "stdout", ts, text: line }];
}
