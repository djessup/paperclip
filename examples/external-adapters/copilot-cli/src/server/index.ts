import type {
  AdapterSessionCodec,
  ServerAdapterModule,
} from "@paperclipai/adapter-utils";
import { agentConfigurationDoc, models, type } from "../index.js";
import {
  DEFAULT_ALLOWED_TOOLS,
  normalizeCopilotExternalConfig,
} from "./config.js";
import { execute as executeCopilotExternal } from "./execute.js";
import { normalizeCopilotSessionId } from "./parse.js";
import { listCopilotSkills, syncCopilotSkills } from "./skills.js";
import { testEnvironment } from "./test.js";

const sessionCodec: AdapterSessionCodec = {
  deserialize(raw) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    const sessionId =
      normalizeCopilotSessionId(record.sessionId) ??
      normalizeCopilotSessionId(record.session_id);
    if (!sessionId) return null;
    const cwd = typeof record.cwd === "string" && record.cwd.trim() ? record.cwd.trim() : null;
    return { sessionId, ...(cwd ? { cwd } : {}) };
  },
  serialize(params) {
    if (!params) return null;
    const sessionId =
      normalizeCopilotSessionId(params.sessionId) ??
      normalizeCopilotSessionId(params.session_id);
    if (!sessionId) return null;
    const cwd = typeof params.cwd === "string" && params.cwd.trim() ? params.cwd.trim() : null;
    return { sessionId, ...(cwd ? { cwd } : {}) };
  },
  getDisplayId(params) {
    if (!params) return null;
    return normalizeCopilotSessionId(params.sessionId) ?? normalizeCopilotSessionId(params.session_id);
  },
};

const execute: ServerAdapterModule["execute"] = (ctx) =>
  executeCopilotExternal({
    ...ctx,
    config: normalizeCopilotExternalConfig(ctx.config),
  });

export function createServerAdapter(): ServerAdapterModule {
  return {
    type,
    execute,
    testEnvironment,
    sessionCodec,
    runtimeToolDelivery: "environment",
    supportsLocalAgentJwt: true,
    supportsInstructionsBundle: false,
    requiresMaterializedRuntimeSkills: false,
    listSkills: async (ctx) => ({
      ...await listCopilotSkills(ctx),
      adapterType: type,
    }),
    syncSkills: async (ctx, desiredSkills) => ({
      ...await syncCopilotSkills(ctx, desiredSkills),
      adapterType: type,
    }),
    models,
    agentConfigurationDoc,
    getConfigSchema: () => ({
      fields: [
        {
          key: "command",
          label: "Copilot CLI command",
          type: "text",
          default: "copilot",
          hint: "Executable name or absolute path on the Paperclip host.",
        },
        {
          key: "allowedTools",
          label: "Allowed tools",
          type: "text",
          default: DEFAULT_ALLOWED_TOOLS.join(", "),
          hint: "Comma-separated Copilot CLI tools. Shell access can run arbitrary commands.",
        },
        {
          key: "timeoutSec",
          label: "Run timeout (seconds)",
          type: "number",
          default: 0,
          hint: "Set to 0 to disable the run timeout.",
        },
        {
          key: "graceSec",
          label: "Termination grace period (seconds)",
          type: "number",
          default: 15,
        },
      ],
    }),
  };
}

export {
  isCopilotUnknownSessionError,
  normalizeCopilotSessionId,
  parseCopilotJsonl,
} from "./parse.js";
