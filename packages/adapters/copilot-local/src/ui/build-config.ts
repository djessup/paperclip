import { buildAdapterEnvConfig, type CreateConfigValues } from "@paperclipai/adapter-utils";
import { DEFAULT_ALLOWED_TOOLS } from "../index.js";

function parseAllowedTools(value: unknown): string[] {
  const tools = Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : typeof value === "string"
      ? value.split(",")
      : DEFAULT_ALLOWED_TOOLS;
  return tools.map((tool) => tool.trim()).filter(Boolean);
}

export function buildCopilotLocalConfig(v: Partial<CreateConfigValues>): Record<string, unknown> {
  const schemaValues = v.adapterSchemaValues ?? {};
  const command = typeof schemaValues.copilotCommand === "string"
    ? schemaValues.copilotCommand.trim()
    : "";
  const config: Record<string, unknown> = {
    allowedTools: parseAllowedTools(v.adapterSchemaValues?.copilotAllowedTools),
    timeoutSec: v.timeoutSec ?? 0,
    graceSec: 15,
  };
  if (v.cwd) config.cwd = v.cwd;
  if (v.model) config.model = v.model;
  if (command && command !== "copilot") config.command = command;
  if (v.promptTemplate) config.promptTemplate = v.promptTemplate;
  const env = buildAdapterEnvConfig(v.envBindings ?? {}, v.envVars ?? "");
  if (Object.keys(env).length > 0) config.env = env;
  return config;
}
