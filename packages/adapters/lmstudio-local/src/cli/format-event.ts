import pc from "picocolors";

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function printLmStudioStreamEvent(raw: string, debug: boolean): void {
  const line = raw.trim();
  if (!line) return;

  let event: Record<string, unknown>;
  try {
    event = asRecord(JSON.parse(line));
  } catch {
    if (debug) console.log(pc.gray(line));
    return;
  }

  const type = asString(event.type);
  if (type === "chat.start") {
    console.log(pc.blue(`LM Studio: ${asString(event.model_instance_id, "starting chat")}`));
  } else if (type === "model_load.start") {
    console.log(pc.blue(`Loading model ${asString(event.model_instance_id)}`));
  } else if (type === "message.delta") {
    const text = asString(event.content);
    if (text) process.stdout.write(pc.green(text));
  } else if (type === "reasoning.delta") {
    const text = asString(event.content);
    if (text && debug) process.stdout.write(pc.gray(text));
  } else if (type === "tool_call.start" || type === "tool_call.arguments") {
    console.log(pc.yellow(`tool call: ${asString(event.tool, "tool")}`));
  } else if (type === "tool_call.success") {
    console.log(pc.cyan(`tool result: ${asString(event.tool, "tool")}`));
  } else if (type === "tool_call.failure") {
    console.log(pc.red(`tool call failed: ${asString(event.reason, "unknown error")}`));
  } else if (type === "error") {
    console.log(pc.red(asString(asRecord(event.error).message, "LM Studio reported an error.")));
  } else if (type === "chat.end") {
    console.log();
  } else if (debug) {
    console.log(pc.gray(line));
  }
}
