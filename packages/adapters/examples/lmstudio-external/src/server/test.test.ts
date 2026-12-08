import { afterEach, describe, expect, it, vi } from "vitest";
import { lmStudioRequestHeaders } from "./config.js";
import { testEnvironment } from "./test.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("LM Studio environment checks", () => {
  it("checks the model catalog and authenticates with the configured environment token", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      models: [
        { type: "llm", key: "google/gemma-4", display_name: "Gemma 4" },
        { type: "embedding", key: "nomic/embed-text", display_name: "Embeddings" },
      ],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await testEnvironment({
      companyId: "company-1",
      adapterType: "lmstudio_local",
      config: {
        baseUrl: "http://localhost:1234",
        model: "google/gemma-4",
        env: { LM_API_TOKEN: "test-token" },
      },
    });

    expect(result.status).toBe("pass");
    expect(result.checks.map((check) => check.code)).toContain("lmstudio_model_available");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      headers: { Authorization: "Bearer test-token" },
    });
  });

  it("fails clearly when a model has not been selected", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ models: [] }), { status: 200 })));

    const result = await testEnvironment({
      companyId: "company-1",
      adapterType: "lmstudio_local",
      config: {},
    });

    expect(result.status).toBe("fail");
    expect(result.checks).toContainEqual(expect.objectContaining({
      code: "lmstudio_model_missing",
      level: "error",
    }));
  });

  it("does not send an ambient server token to a configured endpoint", () => {
    vi.stubEnv("LM_API_TOKEN", "ambient-server-token");

    expect(lmStudioRequestHeaders({})).not.toHaveProperty("Authorization");
  });
});
