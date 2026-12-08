import { asString, parseObject } from "@paperclipai/adapter-utils/server-utils";
import { DEFAULT_LMSTUDIO_BASE_URL } from "../index.js";

export function resolveLmStudioBaseUrl(config: Record<string, unknown>): string {
  const raw = asString(config.baseUrl, DEFAULT_LMSTUDIO_BASE_URL).trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("LM Studio base URL must be an absolute HTTP or HTTPS URL.");
  }

  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("LM Studio base URL must use HTTP or HTTPS and must not contain credentials, a query, or a fragment.");
  }

  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

export function readLmStudioApiToken(config: Record<string, unknown>): string {
  return asString(parseObject(config.env).LM_API_TOKEN, "").trim();
}

export function lmStudioRequestHeaders(config: Record<string, unknown>): Record<string, string> {
  const token = readLmStudioApiToken(config);
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export async function fetchLmStudioModels(
  baseUrl: string,
  config: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Array<{ id: string; label: string }>> {
  const response = await fetch(`${baseUrl}/api/v1/models`, {
    headers: lmStudioRequestHeaders(config),
    signal,
  });
  if (!response.ok) {
    throw new Error(`LM Studio model list request failed with HTTP ${response.status}.`);
  }

  const payload = parseObject(await response.json());
  const entries = Array.isArray(payload.models) ? payload.models : [];
  return entries.flatMap((entry) => {
    const model = parseObject(entry);
    const id = asString(model.key, "").trim();
    if (model.type !== "llm" || !id) return [];
    return [{ id, label: asString(model.display_name, id).trim() || id }];
  });
}
