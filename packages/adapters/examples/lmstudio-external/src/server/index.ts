import type {
  AdapterConfigSchema,
  AdapterSessionCodec,
  ServerAdapterModule,
} from "@paperclipai/adapter-utils";
import {
  agentConfigurationDoc,
  DEFAULT_LMSTUDIO_BASE_URL,
  DEFAULT_LMSTUDIO_TIMEOUT_SEC,
  models,
  type as adapterType,
} from "../index.js";
import { execute } from "./execute.js";
import { listLmStudioModels } from "./models.js";
import {
  isLmStudioUnknownSessionError,
  parseLmStudioEvent,
  readLmStudioChatResult,
  readLmStudioEventError,
} from "./parse.js";
import { testEnvironment } from "./test.js";

export { execute, listLmStudioModels, testEnvironment };
export {
  isLmStudioUnknownSessionError,
  parseLmStudioEvent,
  readLmStudioChatResult,
  readLmStudioEventError,
};

import { asString, parseObject } from "@paperclipai/adapter-utils/server-utils";

function readSession(raw: unknown): Record<string, unknown> | null {
  const params = parseObject(raw);
  const responseId = asString(params.responseId ?? params.response_id, "").trim();
  const baseUrl = asString(params.baseUrl, "").trim();
  const model = asString(params.model, "").trim();
  const mcpIdentity = asString(params.mcpIdentity, "");
  if (!/^resp_[A-Za-z0-9._-]+$/.test(responseId) || !baseUrl || !model) return null;
  return { responseId, baseUrl, model, mcpIdentity };
}

export const sessionCodec: AdapterSessionCodec = {
  deserialize(raw) {
    return readSession(raw);
  },
  serialize(params) {
    return params ? readSession(params) : null;
  },
  getDisplayId(params) {
    const session = readSession(params);
    return session ? asString(session.responseId, "") || null : null;
  },
};

export function createServerAdapter(): ServerAdapterModule {
  return {
    type: adapterType,
    execute,
    testEnvironment,
    runtimeToolDelivery: "native_mcp",
    supportsToolRefreshOnResume: true,
    supportsLocalAgentJwt: true,
    supportsInstructionsBundle: false,
    requiresMaterializedRuntimeSkills: false,
    models,
    listModels: listLmStudioModels,
    sessionCodec,
    agentConfigurationDoc,
    getConfigSchema: (): AdapterConfigSchema => ({
      fields: [
        {
          key: "baseUrl",
          label: "LM Studio server URL",
          type: "text",
          default: DEFAULT_LMSTUDIO_BASE_URL,
          hint: "Use a URL reachable from the Paperclip server.",
        },
        {
          key: "timeoutSec",
          label: "Request timeout (seconds)",
          type: "number",
          default: DEFAULT_LMSTUDIO_TIMEOUT_SEC,
          hint: "Defaults to 600 seconds. Set to 0 to wait without a timeout.",
        },
      ],
    }),
  };
}
