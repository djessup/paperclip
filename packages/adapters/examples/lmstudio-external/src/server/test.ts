import type {
  AdapterEnvironmentCheck,
  AdapterEnvironmentTestContext,
  AdapterEnvironmentTestResult,
} from "@paperclipai/adapter-utils";
import { asString } from "@paperclipai/adapter-utils/server-utils";
import { fetchLmStudioModels, resolveLmStudioBaseUrl } from "./config.js";

function summarizeStatus(checks: AdapterEnvironmentCheck[]): AdapterEnvironmentTestResult["status"] {
  if (checks.some((check) => check.level === "error")) return "fail";
  if (checks.some((check) => check.level === "warn")) return "warn";
  return "pass";
}

export async function testEnvironment(
  ctx: AdapterEnvironmentTestContext,
): Promise<AdapterEnvironmentTestResult> {
  const checks: AdapterEnvironmentCheck[] = [];
  let baseUrl: string | null = null;
  try {
    baseUrl = resolveLmStudioBaseUrl(ctx.config);
  } catch (error) {
    checks.push({
      code: "lmstudio_base_url_invalid",
      level: "error",
      message: error instanceof Error ? error.message : "LM Studio base URL is invalid.",
    });
  }

  const model = asString(ctx.config.model, "").trim();
  if (!model) {
    checks.push({
      code: "lmstudio_model_missing",
      level: "error",
      message: "Select an LM Studio model.",
      hint: "Choose an installed model from the model list or enter its model key.",
    });
  }

  if (ctx.executionTarget?.kind === "remote") {
    checks.push({
      code: "lmstudio_server_location",
      level: "info",
      message: "LM Studio requests are made from the Paperclip server, not the remote execution environment.",
      hint: "Make sure the configured LM Studio URL is reachable from the Paperclip server.",
    });
  }

  if (baseUrl) {
    try {
      const models = await fetchLmStudioModels(baseUrl, ctx.config, AbortSignal.timeout(5_000));
      checks.push({
        code: "lmstudio_server_reachable",
        level: "info",
        message: `Connected to the LM Studio model API at ${baseUrl}.`,
        detail: `${models.length} local language model${models.length === 1 ? "" : "s"} found.`,
      });

      if (model && !models.some((entry) => entry.id === model)) {
        checks.push({
          code: "lmstudio_model_not_listed",
          level: "warn",
          message: `The selected model "${model}" is not listed by LM Studio.`,
          hint: "Select an installed model or verify the model key and server URL.",
        });
      } else if (model) {
        checks.push({
          code: "lmstudio_model_available",
          level: "info",
          message: `The selected model "${model}" is available.`,
        });
      }
    } catch (error) {
      checks.push({
        code: "lmstudio_server_unreachable",
        level: "error",
        message: "Could not connect to the LM Studio model API.",
        detail: error instanceof Error ? error.message : String(error),
        hint: "Start LM Studio's local server and confirm the URL is reachable from the Paperclip server.",
      });
    }
  }

  return {
    adapterType: ctx.adapterType,
    status: summarizeStatus(checks),
    checks,
    testedAt: new Date().toISOString(),
  };
}
