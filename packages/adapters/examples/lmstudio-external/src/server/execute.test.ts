import type { AdapterExecutionContext } from "@paperclipai/adapter-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { execute } from "./execute.js";

function sse(events: Record<string, unknown>[]): Response {
  const body = events
    .map((event) => `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`)
    .join("");
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

function makeContext(overrides: Partial<AdapterExecutionContext> = {}): AdapterExecutionContext {
  return {
    runId: "run-1",
    agent: {
      id: "agent-1",
      companyId: "company-1",
      name: "Local agent",
      adapterType: "lmstudio_local",
      adapterConfig: {},
    },
    runtime: {
      sessionId: null,
      sessionParams: null,
      sessionDisplayId: null,
      taskKey: "task-1",
    },
    config: {
      baseUrl: "http://localhost:1234",
      model: "google/gemma-4",
      env: { LM_API_TOKEN: "lmstudio-secret" },
      timeoutSec: 30,
    },
    context: { taskId: "task-1", wakeReason: "manual" },
    onLog: vi.fn(async () => {}),
    onMeta: vi.fn(async () => {}),
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("LM Studio execution", () => {
  it("streams a stateful chat with authorized Paperclip MCP tools without logging credentials", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => sse([
      { type: "chat.start", model_instance_id: "google/gemma-4" },
      { type: "message.delta", content: "Ready." },
      {
        type: "chat.end",
        result: {
          model_instance_id: "google/gemma-4",
          response_id: "resp_first",
          output: [{ type: "message", content: "Ready." }],
          stats: { input_tokens: 12, total_output_tokens: 3 },
        },
      },
    ]));
    vi.stubGlobal("fetch", fetchMock);
    const onLog = vi.fn(async (_stream: string, _chunk: string) => {});
    const onMeta = vi.fn(async (_meta: unknown) => {});
    const context = makeContext({
      onLog,
      onMeta,
      runtimeTools: {
        version: 1,
        guidance: "Use Paperclip runtime tools when needed.",
        mcpEndpoint: "https://paperclip.test/mcp/runtime-tools",
        rest: {
          connectionsSearch: "https://paperclip.test/api/connections/search",
          connectionRequest: "https://paperclip.test/api/connections/request",
        },
        bearerToken: "runtime-secret",
        expiresAt: "2026-01-01T00:00:00.000Z",
        tools: ["connections_search", "connection_request"],
      },
      runtimeMcp: {
        getServers: () => [{
          name: "github",
          url: "https://mcp.test/github",
          token: "connection-secret",
          connectionId: "connection-1",
        }],
      },
    });

    const result = await execute(context);
    const requestInit = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const requestBody = JSON.parse(String(requestInit.body)) as {
      model: string;
      integrations: Array<{ server_label: string; headers?: Record<string, string>; allowed_tools?: string[] }>;
    };
    const logged = JSON.stringify({ logs: onLog.mock.calls, metadata: onMeta.mock.calls });

    expect(result).toMatchObject({
      exitCode: 0,
      provider: "lmstudio",
      model: "google/gemma-4",
      usage: { inputTokens: 12, outputTokens: 3 },
      sessionParams: {
        responseId: "resp_first",
        baseUrl: "http://localhost:1234",
        model: "google/gemma-4",
      },
    });
    expect(requestInit.headers).toMatchObject({ Authorization: "Bearer lmstudio-secret" });
    expect(requestBody.model).toBe("google/gemma-4");
    expect(requestBody.integrations).toEqual(expect.arrayContaining([
      expect.objectContaining({
        server_label: "github",
        headers: { Authorization: "Bearer connection-secret" },
      }),
      expect.objectContaining({
        server_label: "paperclip-runtime",
        headers: { Authorization: "Bearer runtime-secret" },
        allowed_tools: ["connections_search", "connection_request"],
      }),
    ]));
    expect(logged).not.toContain("lmstudio-secret");
    expect(logged).not.toContain("connection-secret");
    expect(logged).not.toContain("runtime-secret");
  });

  it("retries a missing prior response once without the stale response id", async () => {
    const failedResume = sse([
      {
        type: "error",
        error: {
          type: "invalid_request",
          code: "invalid_previous_response_id",
          message: "Previous response not found",
        },
      },
      { type: "chat.end", result: { output: [], stats: {} } },
    ]);
    const freshResponse = sse([
      {
        type: "chat.end",
        result: {
          model_instance_id: "google/gemma-4",
          response_id: "resp_fresh",
          output: [{ type: "message", content: "Recovered." }],
          stats: { input_tokens: 10, total_output_tokens: 2 },
        },
      },
    ]);
    const fetchMock = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => Promise.resolve(sse([])))
      .mockResolvedValueOnce(failedResume)
      .mockResolvedValueOnce(freshResponse);
    vi.stubGlobal("fetch", fetchMock);
    const context = makeContext({
      runtime: {
        sessionId: "resp_stale",
        sessionDisplayId: "resp_stale",
        sessionParams: {
          responseId: "resp_stale",
          baseUrl: "http://localhost:1234",
          model: "google/gemma-4",
          mcpIdentity: JSON.stringify({ servers: [], tools: null }),
        },
        taskKey: "task-1",
      },
    });

    const result = await execute(context);
    const firstBody = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as Record<string, unknown>;
    const secondBody = JSON.parse(String((fetchMock.mock.calls[1]?.[1] as RequestInit).body)) as Record<string, unknown>;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(firstBody.previous_response_id).toBe("resp_stale");
    expect(secondBody).not.toHaveProperty("previous_response_id");
    expect(result).toMatchObject({ exitCode: 0, sessionDisplayId: "resp_fresh" });
  });
});
