import { buildAdapterEnvConfig, type CreateConfigValues } from "@paperclipai/adapter-utils";
import {
  DEFAULT_LMSTUDIO_BASE_URL,
  DEFAULT_LMSTUDIO_TIMEOUT_SEC,
} from "../index.js";

export function buildLmStudioLocalConfig(values: CreateConfigValues): Record<string, unknown> {
  const config: Record<string, unknown> = {
    baseUrl: String(values.adapterSchemaValues?.lmstudioBaseUrl ?? DEFAULT_LMSTUDIO_BASE_URL).trim(),
    timeoutSec: Number(values.adapterSchemaValues?.lmstudioTimeoutSec ?? DEFAULT_LMSTUDIO_TIMEOUT_SEC),
  };
  if (values.promptTemplate) config.promptTemplate = values.promptTemplate;
  if (values.model.trim()) config.model = values.model.trim();

  const env = buildAdapterEnvConfig(values.envBindings, values.envVars);
  if (Object.keys(env).length > 0) config.env = env;
  return config;
}
