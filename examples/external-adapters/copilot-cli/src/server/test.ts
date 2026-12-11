import type {
  AdapterEnvironmentCheck,
  AdapterEnvironmentTestContext,
  AdapterEnvironmentTestResult,
} from "@paperclipai/adapter-utils";
import {
  asString,
  ensureAbsoluteDirectory,
  ensureCommandResolvable,
  parseObject,
} from "@paperclipai/adapter-utils/server-utils";

function summarizeStatus(checks: AdapterEnvironmentCheck[]): AdapterEnvironmentTestResult["status"] {
  if (checks.some((check) => check.level === "error")) return "fail";
  if (checks.some((check) => check.level === "warn")) return "warn";
  return "pass";
}

function normalizeEnv(input: unknown): Record<string, string> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return {};
  return Object.fromEntries(
    Object.entries(input).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

interface CopilotEnvironmentTestContext extends AdapterEnvironmentTestContext {
  executionTarget?: { kind: string } | null;
  environmentName?: string | null;
}

export async function testEnvironment(
  ctx: CopilotEnvironmentTestContext,
): Promise<AdapterEnvironmentTestResult> {
  const checks: AdapterEnvironmentCheck[] = [];
  const config = parseObject(ctx.config);
  const command = asString(config.command, "copilot").trim() || "copilot";
  const cwd = asString(config.cwd, process.cwd()).trim() || process.cwd();
  const env = normalizeEnv(config.env);
  const target = ctx.executionTarget;

  if (target && target.kind !== "local") {
    checks.push({
      code: "copilot_cli_external_remote_target_unsupported",
      level: "error",
      message: "copilot_cli_external runs on the Paperclip host and does not support remote execution targets.",
      detail: ctx.environmentName ?? target.kind,
    });
    return {
      adapterType: ctx.adapterType,
      status: "fail",
      checks,
      testedAt: new Date().toISOString(),
    };
  }

  try {
    await ensureAbsoluteDirectory(cwd);
    checks.push({
      code: "copilot_cli_external_cwd_valid",
      level: "info",
      message: `Working directory is valid: ${cwd}`,
    });
  } catch (error) {
    checks.push({
      code: "copilot_cli_external_cwd_invalid",
      level: "error",
      message: error instanceof Error ? error.message : "Working directory is invalid.",
      detail: cwd,
    });
  }

  if (!checks.some((check) => check.level === "error")) {
    try {
      await ensureCommandResolvable(command, cwd, {
        ...process.env,
        ...env,
      });
      checks.push({
        code: "copilot_cli_external_command_resolvable",
        level: "info",
        message: `Copilot CLI is executable: ${command}`,
      });
    } catch (error) {
      checks.push({
        code: "copilot_cli_external_command_unresolvable",
        level: "error",
        message: error instanceof Error ? error.message : "Copilot CLI is not executable.",
        detail: command,
        hint: "Install GitHub Copilot CLI on the Paperclip host or set the command path.",
      });
    }
  }

  const hasConfiguredToken = ["COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"].some(
    (key) => Boolean(env[key]?.trim()),
  );
  checks.push(
    hasConfiguredToken
      ? {
          code: "copilot_cli_external_token_configured",
          level: "info",
          message: "A Copilot-compatible token is configured in the agent environment.",
        }
      : {
          code: "copilot_cli_external_auth_unverified",
          level: "warn",
          message: "No token is configured in the agent environment; an existing Copilot CLI or GitHub CLI login may still work.",
          hint: "Run `copilot login` as the Paperclip host user, or configure COPILOT_GITHUB_TOKEN in the agent environment. This check does not make a model request.",
        },
  );

  const model = asString(config.model, "").trim() || "auto";
  checks.push({
    code: "copilot_cli_external_model_configured",
    level: "info",
    message: `Configured model: ${model}`,
    detail: "Model entitlement and availability are not checked without making a model request.",
  });

  return {
    adapterType: ctx.adapterType,
    status: summarizeStatus(checks),
    checks,
    testedAt: new Date().toISOString(),
  };
}
