export { execute } from "./execute.js";
export { testEnvironment } from "./test.js";
export { listLmStudioModels } from "./models.js";
export {
  isLmStudioUnknownSessionError,
  parseLmStudioEvent,
  readLmStudioChatResult,
  readLmStudioEventError,
} from "./parse.js";

import type { AdapterSessionCodec } from "@paperclipai/adapter-utils";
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
