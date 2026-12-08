import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  createServerAdapter,
  label,
  type,
} from "@paperclipai/adapter-lmstudio-local-external";
import { parseStdoutLine } from "@paperclipai/adapter-lmstudio-local-external/ui-parser";

describe("external package exports", () => {
  it("exports a Paperclip server adapter with Desktop configuration metadata", async () => {
    const adapter = createServerAdapter();
    const schema = await adapter.getConfigSchema?.();

    expect(type).toBe("lmstudio_local");
    expect(label).toBe("LM Studio");
    expect(adapter).toMatchObject({
      type: "lmstudio_local",
      runtimeToolDelivery: "native_mcp",
      supportsToolRefreshOnResume: true,
      supportsLocalAgentJwt: true,
      supportsInstructionsBundle: false,
    });
    expect(schema?.fields.map(({ key }) => key)).toEqual(["baseUrl", "timeoutSec"]);
  });

  it("exports a self-contained parser through the UI parser subpath", async () => {
    expect(parseStdoutLine("not-json", "2026-12-09T00:00:00.000Z")).toEqual([
      { kind: "stdout", ts: "2026-12-09T00:00:00.000Z", text: "not-json" },
    ]);

    const parserSource = await readFile(new URL("../dist/ui-parser.js", import.meta.url), "utf8");
    expect(parserSource).not.toMatch(/^\s*import\b/m);
  });
});
