import { afterEach, describe, expect, it, vi } from "vitest";
import { printLmStudioStreamEvent } from "./format-event.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("printLmStudioStreamEvent", () => {
  it("prints chat and tool events in the run watcher", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    printLmStudioStreamEvent(JSON.stringify({ type: "chat.start", model_instance_id: "google/gemma-4" }), false);
    printLmStudioStreamEvent(JSON.stringify({ type: "tool_call.failure", reason: "Unavailable" }), false);

    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls[0]?.[0]).toContain("LM Studio");
    expect(log.mock.calls[1]?.[0]).toContain("tool call failed");
  });
});
