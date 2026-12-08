import type { CreateConfigValues } from "@paperclipai/adapter-utils";
import { describe, expect, it } from "vitest";
import { DEFAULT_LMSTUDIO_BASE_URL, DEFAULT_LMSTUDIO_TIMEOUT_SEC } from "../index.js";
import { buildLmStudioLocalConfig } from "./build-config.js";

function makeValues(overrides: Partial<CreateConfigValues> = {}): CreateConfigValues {
  return {
    adapterType: "lmstudio_local",
    cwd: "",
    promptTemplate: "Work on {{context.taskId}}.",
    model: "google/gemma-4",
    thinkingEffort: "",
    chrome: false,
    dangerouslySkipPermissions: false,
    search: false,
    fastMode: false,
    dangerouslyBypassSandbox: false,
    command: "",
    args: "",
    extraArgs: "",
    envVars: "",
    envBindings: {},
    url: "",
    bootstrapPrompt: "",
    maxTurnsPerRun: 1,
    heartbeatEnabled: true,
    intervalSec: 300,
    ...overrides,
  };
}

describe("buildLmStudioLocalConfig", () => {
  it("uses the default server URL and timeout while preserving the selected model and prompt", () => {
    expect(buildLmStudioLocalConfig(makeValues())).toEqual({
      baseUrl: DEFAULT_LMSTUDIO_BASE_URL,
      timeoutSec: DEFAULT_LMSTUDIO_TIMEOUT_SEC,
      model: "google/gemma-4",
      promptTemplate: "Work on {{context.taskId}}.",
    });
  });

  it("stores an explicit server URL, timeout, and bound environment", () => {
    expect(buildLmStudioLocalConfig(makeValues({
      adapterSchemaValues: {
        lmstudioBaseUrl: "http://lmstudio.internal:1234/",
        lmstudioTimeoutSec: 120,
      },
      envBindings: {
        LM_API_TOKEN: { type: "secret_ref", secretId: "lmstudio-token", version: "latest" },
      },
    }))).toMatchObject({
      baseUrl: "http://lmstudio.internal:1234/",
      timeoutSec: 120,
      env: {
        LM_API_TOKEN: { type: "secret_ref", secretId: "lmstudio-token", version: "latest" },
      },
    });
  });
});
