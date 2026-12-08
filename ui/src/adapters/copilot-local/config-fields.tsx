import { configFieldsForSection } from "../config-sections";
import type { AdapterConfigFieldsProps } from "../types";
import { Field, DraftInput } from "../../components/agent-config-primitives";
import { DEFAULT_ALLOWED_TOOLS } from "@paperclipai/adapter-copilot-local";

const inputClass =
  "w-full rounded-md border border-border px-2.5 py-1.5 bg-transparent outline-none text-sm font-mono placeholder:text-muted-foreground/40";

function toToolList(value: unknown): string {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string").join(", ");
  }
  return typeof value === "string" ? value : DEFAULT_ALLOWED_TOOLS.join(", ");
}

function parseToolList(value: string): string[] {
  return value.split(",").map((tool) => tool.trim()).filter(Boolean);
}

export function CopilotLocalConfigFields({
  section,
  isCreate,
  values,
  set,
  config,
  eff,
  mark,
}: AdapterConfigFieldsProps) {
  const allowedTools = isCreate
    ? values!.adapterSchemaValues?.copilotAllowedTools
    : eff("adapterConfig", "allowedTools", config.allowedTools ?? DEFAULT_ALLOWED_TOOLS);
  const command = isCreate
    ? values!.adapterSchemaValues?.copilotCommand ?? "copilot"
    : eff("adapterConfig", "command", String(config.command ?? "copilot"));

  return configFieldsForSection(section, (
    <>
      <Field
        label="Allowed Copilot tools"
        hint="Comma-separated tools the CLI may run without asking. The default shell tool can execute arbitrary commands; remove it if the agent should not run commands."
      >
        <DraftInput
          value={toToolList(allowedTools)}
          onCommit={(value) => {
            const parsed = parseToolList(value);
            if (isCreate) {
              set!({
                adapterSchemaValues: {
                  ...values!.adapterSchemaValues,
                  copilotAllowedTools: parsed,
                },
              });
            } else {
              mark("adapterConfig", "allowedTools", parsed);
            }
          }}
          immediate
          className={inputClass}
          placeholder={DEFAULT_ALLOWED_TOOLS.join(", ")}
        />
      </Field>
      <Field
        configSection="advanced"
        label="Copilot CLI command"
        hint="Optional command or absolute path. Leave as copilot to use the executable on the Paperclip host's PATH."
      >
        <DraftInput
          value={typeof command === "string" ? command : "copilot"}
          onCommit={(value) => {
            const normalized = value.trim();
            if (isCreate) {
              set!({
                adapterSchemaValues: {
                  ...values!.adapterSchemaValues,
                  copilotCommand: normalized,
                },
              });
            } else {
              mark("adapterConfig", "command", normalized === "copilot" ? undefined : normalized || undefined);
            }
          }}
          immediate
          className={inputClass}
          placeholder="copilot"
        />
      </Field>
    </>
  ));
}
