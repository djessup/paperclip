import { describe, expect, it } from "vitest";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CreateConfigValues } from "@paperclipai/adapter-utils";
import { DEFAULT_ALLOWED_TOOLS } from "@paperclipai/adapter-copilot-local";
import {
  isCopilotUnknownSessionError,
  normalizeCopilotSessionId,
  parseCopilotJsonl,
  execute,
  sessionCodec,
  testEnvironment,
} from "@paperclipai/adapter-copilot-local/server";
import {
  buildCopilotLocalConfig,
  parseCopilotStdoutLine,
} from "@paperclipai/adapter-copilot-local/ui";

describe("copilot_local adapter", () => {
  it("parses session, response, and usage events from JSONL", () => {
    const parsed = parseCopilotJsonl([
      JSON.stringify({
        type: "session.start",
        data: { sessionId: "session_123", selectedModel: "claude-sonnet-4.5" },
      }),
      JSON.stringify({ type: "assistant.message", data: { content: "Done." } }),
      JSON.stringify({
        type: "assistant.usage",
        data: { inputTokens: 9, cacheReadTokens: 2, cacheWriteTokens: 1, outputTokens: 4 },
      }),
    ].join("\n"));

    expect(parsed).toEqual({
      sessionId: "session_123",
      model: "claude-sonnet-4.5",
      summary: "Done.",
      errors: [],
      usage: {
        inputTokens: 8,
        outputTokens: 4,
        cachedInputTokens: 2,
        cacheWriteTokens: 1,
      },
    });
  });

  it("rejects malformed session IDs and detects missing-session errors", () => {
    expect(normalizeCopilotSessionId("session-123")).toBe("session-123");
    expect(normalizeCopilotSessionId("--allow-all-tools")).toBeNull();
    expect(isCopilotUnknownSessionError("", "Session not found")).toBe(true);
    expect(isCopilotUnknownSessionError("", "network unavailable")).toBe(false);
  });

  it("round-trips only valid session IDs", () => {
    const params = { sessionId: "session_123", cwd: "/workspace" };
    expect(sessionCodec.deserialize(params)).toEqual(params);
    expect(sessionCodec.serialize(params)).toEqual(params);
    expect(sessionCodec.getDisplayId?.(params)).toBe("session_123");
    expect(sessionCodec.serialize({ sessionId: "--resume" })).toBeNull();
  });

  it("builds safe defaults and keeps custom tool and command settings", () => {
    const defaults = buildCopilotLocalConfig({
      envBindings: {},
      envVars: "",
    } satisfies Partial<CreateConfigValues>);
    expect(defaults.allowedTools).toEqual(DEFAULT_ALLOWED_TOOLS);
    expect(defaults.command).toBeUndefined();

    const config = buildCopilotLocalConfig({
      adapterSchemaValues: {
        copilotAllowedTools: ["read", "write"],
        copilotCommand: "/opt/homebrew/bin/copilot",
      },
      cwd: "/workspace",
      model: "custom-model",
      promptTemplate: "Work on {{context.taskId}}",
      timeoutSec: 90,
      envBindings: {},
      envVars: "",
    } satisfies Partial<CreateConfigValues>);
    expect(config).toMatchObject({
      allowedTools: ["read", "write"],
      command: "/opt/homebrew/bin/copilot",
      cwd: "/workspace",
      model: "custom-model",
      promptTemplate: "Work on {{context.taskId}}",
      timeoutSec: 90,
      graceSec: 15,
    });
  });

  it("parses UI transcript entries and preserves malformed tool events", () => {
    expect(parseCopilotStdoutLine(
      JSON.stringify({
        type: "assistant.message_delta",
        data: { deltaContent: "Hello" },
      }),
      "2026-12-08T00:00:00.000Z",
    )).toEqual([{
      kind: "assistant",
      ts: "2026-12-08T00:00:00.000Z",
      text: "Hello",
      delta: true,
    }]);

    const malformedToolEvent = JSON.stringify({
      type: "tool.execution_complete",
      data: { toolName: "shell", result: "done" },
    });
    expect(parseCopilotStdoutLine(malformedToolEvent, "ts")).toEqual([{
      kind: "stdout",
      ts: "ts",
      text: malformedToolEvent,
    }]);
  });

  it("reports CLI and authentication checks without exposing token values", async () => {
    const testResult = await testEnvironment({
      companyId: "company-test",
      adapterType: "copilot_local",
      config: {
        command: process.execPath,
        cwd: process.cwd(),
        model: "auto",
        env: { COPILOT_GITHUB_TOKEN: "test-secret-value" },
      },
    });

    expect(testResult.status).toBe("pass");
    expect(testResult.checks.map((check) => check.code)).toContain(
      "copilot_local_token_configured",
    );
    expect(JSON.stringify(testResult)).not.toContain("test-secret-value");
  });

  it("fails the environment check for a missing working directory", async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), "copilot-local-cwd-test-"));
    try {
      const testResult = await testEnvironment({
        companyId: "company-test",
        adapterType: "copilot_local",
        config: {
          command: process.execPath,
          cwd: path.join(temporary, "missing"),
        },
      });

      expect(testResult.status).toBe("fail");
      expect(testResult.checks.map((check) => check.code)).toContain(
        "copilot_local_cwd_invalid",
      );
      expect(testResult.checks.map((check) => check.code)).not.toContain(
        "copilot_local_command_resolvable",
      );
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  });

  it("resumes local sessions and filters ambient credentials from invocation logs", async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), "copilot-local-test-"));
    const cwd = path.join(temporary, "workspace");
    const copilotHome = path.join(temporary, "copilot-home");
    const command = path.join(temporary, "copilot");
    const previousGhToken = process.env.GH_TOKEN;
    await mkdir(cwd, { recursive: true });
    await writeFile(command, `#!/usr/bin/env node
console.log(JSON.stringify({
  type: "session.resume",
  data: {
    sessionId: "session_123",
    selectedModel: "auto",
    resumeArgPresent: process.argv.includes("--resume"),
    configuredTokenPresent: Boolean(process.env.COPILOT_GITHUB_TOKEN),
    apiTokenPresent: Boolean(process.env.PAPERCLIP_API_KEY),
    ambientTokenPresent: Object.hasOwn(process.env, "GH_TOKEN")
  }
}));
`);
    await chmod(command, 0o755);
    process.env.GH_TOKEN = "ambient-secret-value";

    try {
      const metadata: unknown[] = [];
      const stdout: string[] = [];
      const result = await execute({
        runId: "run-test",
        agent: {
          id: "agent-test",
          companyId: "company-test",
          name: "Copilot",
          adapterType: "copilot_local",
          adapterConfig: {},
        },
        runtime: {
          sessionId: "session_123",
          sessionParams: { sessionId: "session_123", cwd },
          sessionDisplayId: "session_123",
          taskKey: "task-test",
        },
        config: {
          command,
          cwd,
          model: "auto",
          allowedTools: ["read"],
          env: {
            COPILOT_HOME: copilotHome,
            COPILOT_GITHUB_TOKEN: "configured-secret-value",
          },
          timeoutSec: 10,
        },
        context: { taskId: "task-test" },
        authToken: "paperclip-secret-value",
        onLog: async (stream, chunk) => {
          if (stream === "stdout") stdout.push(chunk);
        },
        onMeta: async (meta) => {
          metadata.push(meta);
        },
      });

      expect(result.sessionId).toBe("session_123");
      expect(result.sessionParams).toEqual({ sessionId: "session_123", cwd });
      expect(JSON.parse(stdout.join("")).data).toEqual({
        sessionId: "session_123",
        selectedModel: "auto",
        resumeArgPresent: true,
        configuredTokenPresent: true,
        apiTokenPresent: true,
        ambientTokenPresent: false,
      });
      expect(JSON.stringify(metadata)).toContain("--resume");
      expect(JSON.stringify(metadata)).toContain("--secret-env-vars");
      expect(JSON.stringify(metadata)).not.toContain("configured-secret-value");
      expect(JSON.stringify(metadata)).not.toContain("paperclip-secret-value");
      expect(JSON.stringify(metadata)).not.toContain("ambient-secret-value");
    } finally {
      if (previousGhToken === undefined) delete process.env.GH_TOKEN;
      else process.env.GH_TOKEN = previousGhToken;
      await rm(temporary, { recursive: true, force: true });
    }
  });
});
