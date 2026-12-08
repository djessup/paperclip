import { describe, expect, it } from "vitest";
import { parseLmStudioStdoutLine } from "./parse-stdout.js";

describe("parseLmStudioStdoutLine", () => {
  it("parses streamed assistant text and tool results", () => {
    expect(parseLmStudioStdoutLine(JSON.stringify({
      type: "message.delta",
      content: "Hello",
    }), "now")).toEqual([{ kind: "assistant", ts: "now", text: "Hello", delta: true }]);

    expect(parseLmStudioStdoutLine(JSON.stringify({
      type: "tool_call.success",
      tool: "connections_search",
      output: "Found a connection",
    }), "now")).toEqual([{
      kind: "tool_result",
      ts: "now",
      toolUseId: "lmstudio:connections_search",
      toolName: "connections_search",
      content: "Found a connection",
      isError: false,
    }]);
  });

  it("keeps unrecognized output visible", () => {
    expect(parseLmStudioStdoutLine("plain output", "now")).toEqual([
      { kind: "stdout", ts: "now", text: "plain output" },
    ]);
  });
});
