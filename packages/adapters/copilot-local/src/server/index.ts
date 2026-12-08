import type { AdapterSessionCodec } from "@paperclipai/adapter-utils";
import { normalizeCopilotSessionId } from "./parse.js";

export const sessionCodec: AdapterSessionCodec = {
  deserialize(raw: unknown) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    const sessionId =
      normalizeCopilotSessionId(record.sessionId) ??
      normalizeCopilotSessionId(record.session_id);
    if (!sessionId) return null;
    const cwd = typeof record.cwd === "string" && record.cwd.trim() ? record.cwd.trim() : null;
    return { sessionId, ...(cwd ? { cwd } : {}) };
  },
  serialize(params: Record<string, unknown> | null) {
    if (!params) return null;
    const sessionId =
      normalizeCopilotSessionId(params.sessionId) ??
      normalizeCopilotSessionId(params.session_id);
    if (!sessionId) return null;
    const cwd = typeof params.cwd === "string" && params.cwd.trim() ? params.cwd.trim() : null;
    return { sessionId, ...(cwd ? { cwd } : {}) };
  },
  getDisplayId(params: Record<string, unknown> | null) {
    if (!params) return null;
    return normalizeCopilotSessionId(params.sessionId) ?? normalizeCopilotSessionId(params.session_id);
  },
};

export { execute } from "./execute.js";
export { testEnvironment } from "./test.js";
export { listCopilotSkills, syncCopilotSkills } from "./skills.js";
export {
  isCopilotUnknownSessionError,
  normalizeCopilotSessionId,
  parseCopilotJsonl,
} from "./parse.js";
