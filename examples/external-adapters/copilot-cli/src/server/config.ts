export const DEFAULT_ALLOWED_TOOLS = ["read", "write", "shell"];

export function normalizeCopilotExternalConfig(
  config: Record<string, unknown>,
): Record<string, unknown> {
  const configuredTools = config.allowedTools;
  const allowedTools = Array.isArray(configuredTools)
    ? configuredTools.filter((tool): tool is string => typeof tool === "string").map((tool) => tool.trim()).filter(Boolean)
    : typeof configuredTools === "string"
      ? configuredTools.split(/[,\n]/).map((tool) => tool.trim()).filter(Boolean)
      : [...DEFAULT_ALLOWED_TOOLS];

  return { ...config, allowedTools };
}
