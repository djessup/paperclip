import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readlink, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServerAdapter, type } from "../dist/index.js";
import { createServerAdapter as createServerAdapterFromSubpath } from "../dist/server/index.js";
import { normalizeCopilotExternalConfig } from "../dist/server/config.js";
import { buildCopilotExternalEnvironment } from "../dist/server/execute.js";
import { syncCopilotSkills } from "../dist/server/skills.js";
import { parseStdoutLine } from "../dist/ui-parser.js";
import { testEnvironment } from "../dist/server/test.js";
import {
  getUiParserSource,
  loadExternalAdapterPackage,
} from "../../../../server/src/adapters/plugin-loader.ts";

test("exports an external adapter with Desktop configuration fields", async () => {
  const adapter = createServerAdapter();
  assert.equal(adapter.type, type);
  assert.equal(adapter.type, "copilot_cli_external");
  assert.equal(createServerAdapterFromSubpath().type, type);
  assert.equal(typeof adapter.execute, "function");
  assert.equal(typeof adapter.testEnvironment, "function");
  assert.equal(typeof adapter.listSkills, "function");
  assert.equal(typeof adapter.syncSkills, "function");
  assert.equal(adapter.runtimeToolDelivery, "environment");
  assert.equal(adapter.supportsLocalAgentJwt, true);
  assert.equal(adapter.supportsInstructionsBundle, false);
  assert.equal(adapter.requiresMaterializedRuntimeSkills, false);
  assert.equal(adapter.models?.[0]?.id, "auto");

  const schema = await adapter.getConfigSchema?.();
  assert.ok(schema);
  assert.deepEqual(
    schema.fields.map((field) => field.key),
    ["command", "allowedTools", "timeoutSec", "graceSec"],
  );
});

test("normalizes the generic Desktop allowed-tools field for Copilot CLI", () => {
  assert.deepEqual(
    normalizeCopilotExternalConfig({ allowedTools: "read, shell\nwrite" }).allowedTools,
    ["read", "shell", "write"],
  );
  assert.deepEqual(
    normalizeCopilotExternalConfig({}).allowedTools,
    ["read", "write", "shell"],
  );
  assert.deepEqual(
    normalizeCopilotExternalConfig({ allowedTools: ["read", 1, " shell "] }).allowedTools,
    ["read", "shell"],
  );
});

test("blocks inherited credentials but keeps explicit adapter credentials", () => {
  const keys = [
    "COPILOT_GITHUB_TOKEN",
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "PAPERCLIP_API_KEY",
    "PAPERCLIP_AGENT_ID",
    "PAPERCLIP_AGENT_PRIVATE_KEY",
    "PAPERCLIP_RUNTIME_TOOLS_TOKEN",
    "PAPERCLIP_WAKE_PAYLOAD_JSON",
    "PAPERCLIPAI_CMD",
  ];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) process.env[key] = `inherited-${key}`;

  try {
    const base = {
      agent: { id: "agent-1", companyId: "company-1" },
      config: {},
      runId: "run-1",
      context: {},
    };
    const inherited = buildCopilotExternalEnvironment(base);
    for (const key of keys) {
      if (key === "PAPERCLIP_AGENT_ID") continue;
      assert.equal(inherited[key], "");
    }
    assert.equal(inherited.PAPERCLIP_AGENT_ID, "agent-1");

    const configured = buildCopilotExternalEnvironment({
      ...base,
      authToken: "run-token",
      config: {
        env: {
          COPILOT_GITHUB_TOKEN: "configured-token",
          PAPERCLIP_API_KEY: "configured-paperclip-token",
          PAPERCLIP_AGENT_ID: "configured-agent",
        },
      },
    });
    assert.equal(configured.COPILOT_GITHUB_TOKEN, "configured-token");
    assert.equal(configured.GH_TOKEN, "");
    assert.equal(configured.GITHUB_TOKEN, "");
    assert.equal(configured.PAPERCLIP_API_KEY, "run-token");
    assert.equal(configured.PAPERCLIP_AGENT_ID, "agent-1");
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("rejects remote execution targets in environment checks", async () => {
  const result = await testEnvironment({
    companyId: "company-1",
    adapterType: "copilot_cli_external",
    config: {},
    executionTarget: { kind: "ssh" },
    environmentName: "Remote host",
  });
  assert.equal(result.status, "fail");
  assert.equal(result.checks[0]?.code, "copilot_cli_external_remote_target_unsupported");
});

test("syncs Paperclip skills without replacing user-installed skills", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "copilot-cli-external-skills-"));
  const source = path.join(root, "source", "example");
  const copilotHome = path.join(root, "copilot-home");
  const userSkill = path.join(copilotHome, "skills", "custom");
  const skillKey = "paperclipai/paperclip/example";

  try {
    await mkdir(source, { recursive: true });
    await mkdir(userSkill, { recursive: true });
    const snapshot = await syncCopilotSkills(
      {
        adapterType: "copilot_cli_external",
        config: {
          env: { COPILOT_HOME: copilotHome },
          paperclipRuntimeSkills: [
            {
              key: skillKey,
              runtimeName: "example",
              source,
              sourceStatus: "available",
            },
          ],
        },
      },
      [skillKey],
    );

    assert.equal(await readlink(path.join(copilotHome, "skills", "example")), source);
    assert.equal(snapshot.entries.find((entry) => entry.key === skillKey)?.state, "installed");
    assert.equal(snapshot.entries.find((entry) => entry.key === "custom")?.state, "external");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("parses Copilot sessions, tools, and unrecognized lines for the run viewer", () => {
  const ts = "2026-12-09T00:00:00.000Z";
  assert.deepEqual(
    parseStdoutLine('{"type":"session.start","data":{"sessionId":"abc","selectedModel":"auto"}}', ts),
    [{ kind: "init", ts, sessionId: "abc", model: "auto" }],
  );
  assert.deepEqual(
    parseStdoutLine('{"type":"tool.execution_start","data":{"toolCallId":"tool-1","toolName":"shell","arguments":{"command":"pwd"}}}', ts),
    [{ kind: "tool_call", ts, name: "shell", toolUseId: "tool-1", input: { command: "pwd" } }],
  );
  assert.deepEqual(
    parseStdoutLine('{"type":"tool.execution_complete","data":{"toolCallId":"tool-1","toolName":"shell","result":"ok","success":true}}', ts),
    [{ kind: "tool_result", ts, toolUseId: "tool-1", content: "ok", isError: false }],
  );
  assert.deepEqual(parseStdoutLine("plain output", ts), [{ kind: "stdout", ts, text: "plain output" }]);
});

test("loads through Paperclip's external adapter plugin loader", async () => {
  const packageDir = fileURLToPath(new URL("../", import.meta.url));
  const adapter = await loadExternalAdapterPackage(
    "@paperclipai/adapter-copilot-cli-external",
    packageDir,
  );
  assert.equal(adapter.type, type);
  assert.match(getUiParserSource(type) ?? "", /function parseStdoutLine/);
});

test("ships a self-contained browser parser", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  ) as {
    exports: Record<string, string>;
    paperclip: { adapterUiParser: string };
  };
  assert.equal(manifest.exports["."], "./dist/index.js");
  assert.equal(manifest.exports["./ui-parser"], "./dist/ui-parser.js");
  assert.equal(manifest.paperclip.adapterUiParser, "1.0.0");

  const source = await readFile(new URL("../dist/ui-parser.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /^\s*import\b/m);
  assert.doesNotMatch(source, /\brequire\s*\(/);
});
