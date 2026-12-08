import pc from "picocolors";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function printCopilotStreamEvent(raw: string, debug: boolean): void {
  const line = raw.trim();
  if (!line) return;
  const event = asRecord(safeJsonParse(line));
  if (!event) {
    console.log(line);
    return;
  }

  const type = asString(event.type);
  const data = asRecord(event.data) ?? event;

  if (type === "assistant.message_delta") {
    const text = asString(data.deltaContent);
    if (text) console.log(pc.green(text));
  } else if (type === "assistant.message") {
    const text = asString(data.content);
    if (text) console.log(pc.green(`assistant: ${text}`));
  } else if (type === "tool.execution_start") {
    console.log(pc.yellow(`tool_call: ${asString(data.toolName, "tool")}`));
    if (data.arguments !== undefined) console.log(pc.gray(JSON.stringify(data.arguments, null, 2)));
  } else if (type === "tool.execution_complete") {
    const result = data.result;
    if (result !== undefined) {
      const text = typeof result === "string" ? result : JSON.stringify(result);
      console.log(data.success === false ? pc.red(text) : pc.gray(text));
    }
  } else if (type === "session.start" || type === "session.resume") {
    console.log(pc.blue(`Copilot session: ${asString(data.sessionId, asString(data.id, "started"))}`));
  } else if (type.endsWith(".error")) {
    console.log(pc.red(asString(data.message, line)));
  } else if (debug) {
    console.log(pc.gray(line));
  }
}
