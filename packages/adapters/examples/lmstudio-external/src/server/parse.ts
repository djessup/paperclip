import { asNumber, asString, parseObject } from "@paperclipai/adapter-utils/server-utils";

export interface LmStudioChatResult {
  modelInstanceId: string | null;
  responseId: string | null;
  summary: string;
  inputTokens: number;
  outputTokens: number;
  hasUsage: boolean;
}

export function parseLmStudioEvent(value: unknown): Record<string, unknown> | null {
  const event = parseObject(value);
  return Object.keys(event).length > 0 ? event : null;
}

export function readLmStudioEventError(event: Record<string, unknown>): string | null {
  const error = parseObject(event.error);
  const message =
    asString(error.message, "").trim() ||
    asString(error.error, "").trim() ||
    asString(event.message, "").trim() ||
    asString(event.reason, "").trim();
  return message || null;
}

export function isLmStudioUnknownSessionError(value: unknown): boolean {
  const error = parseObject(value);
  const code = asString(error.code, "").toLowerCase();
  if (["invalid_previous_response_id", "response_not_found", "unknown_response_id"].includes(code)) {
    return true;
  }

  const message = [
    asString(error.message, ""),
    asString(error.error, ""),
    asString(error.detail, ""),
  ].join(" ");
  return /previous_response_id|response[_ ]id/i.test(message) &&
    /not found|unknown|invalid|expired|does not exist/i.test(message);
}

function readMessageContent(value: unknown): string {
  if (typeof value === "string") return value.trim();
  const content = parseObject(value);
  return asString(content.text, "").trim() || asString(content.content, "").trim();
}

export function readLmStudioChatResult(
  event: Record<string, unknown>,
): LmStudioChatResult | null {
  if (event.type !== "chat.end") return null;
  const result = parseObject(event.result);
  if (Object.keys(result).length === 0) return null;

  const messages = (Array.isArray(result.output) ? result.output : [])
    .map(parseObject)
    .filter((entry) => entry.type === "message")
    .map((entry) => readMessageContent(entry.content))
    .filter(Boolean);
  const stats = parseObject(result.stats);
  const hasUsage =
    typeof stats.input_tokens === "number" &&
    Number.isFinite(stats.input_tokens) &&
    typeof stats.total_output_tokens === "number" &&
    Number.isFinite(stats.total_output_tokens);

  return {
    modelInstanceId: asString(result.model_instance_id, "").trim() || null,
    responseId: asString(result.response_id, "").trim() || null,
    summary: messages.join("\n\n"),
    inputTokens: asNumber(stats.input_tokens, 0),
    outputTokens: asNumber(stats.total_output_tokens, 0),
    hasUsage,
  };
}
