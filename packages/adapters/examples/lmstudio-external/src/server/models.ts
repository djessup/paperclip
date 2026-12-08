import { DEFAULT_LMSTUDIO_BASE_URL } from "../index.js";
import { fetchLmStudioModels } from "./config.js";

export async function listLmStudioModels(): Promise<Array<{ id: string; label: string }>> {
  return fetchLmStudioModels(
    DEFAULT_LMSTUDIO_BASE_URL,
    {},
    AbortSignal.timeout(5_000),
  );
}
