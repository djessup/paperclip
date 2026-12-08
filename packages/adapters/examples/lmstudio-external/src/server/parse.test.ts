import { describe, expect, it } from "vitest";
import {
  isLmStudioUnknownSessionError,
  parseLmStudioEvent,
  readLmStudioChatResult,
} from "./parse.js";
import { sessionCodec } from "./index.js";

describe("LM Studio response parsing", () => {
  it("extracts response text, per-run usage, and the resumable response id", () => {
    const event = parseLmStudioEvent({
      type: "chat.end",
      result: {
        model_instance_id: "google/gemma-4",
        response_id: "resp_abc123",
        output: [
          { type: "reasoning", content: "thinking" },
          { type: "message", content: "The result." },
        ],
        stats: { input_tokens: 18, total_output_tokens: 7 },
      },
    });

    expect(event).not.toBeNull();
    expect(readLmStudioChatResult(event!)).toEqual({
      modelInstanceId: "google/gemma-4",
      responseId: "resp_abc123",
      summary: "The result.",
      inputTokens: 18,
      outputTokens: 7,
      hasUsage: true,
    });
  });

  it("only retries errors that identify a missing prior response", () => {
    expect(isLmStudioUnknownSessionError({
      code: "invalid_previous_response_id",
      message: "Previous response not found",
    })).toBe(true);
    expect(isLmStudioUnknownSessionError({ message: "Model not found" })).toBe(false);
  });

  it("round-trips validated response ids through the session codec", () => {
    const session = {
      responseId: "resp_abc123",
      baseUrl: "http://localhost:1234",
      model: "google/gemma-4",
      mcpIdentity: "[]",
    };

    expect(sessionCodec.deserialize(session)).toEqual(session);
    expect(sessionCodec.serialize(session)).toEqual(session);
    expect(sessionCodec.getDisplayId?.(session)).toBe("resp_abc123");
    expect(sessionCodec.deserialize({ ...session, responseId: "not-a-response-id" })).toBeNull();
  });
});
