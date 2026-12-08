import { configFieldsForSection } from "../config-sections";
import type { AdapterConfigFieldsProps } from "../types";
import { DraftInput, DraftNumberInput, Field } from "../../components/agent-config-primitives";
import {
  DEFAULT_LMSTUDIO_BASE_URL,
  DEFAULT_LMSTUDIO_TIMEOUT_SEC,
} from "@paperclipai/adapter-lmstudio-local";

const inputClass =
  "w-full rounded-md border border-border px-2.5 py-1.5 bg-transparent outline-none text-sm font-mono placeholder:text-muted-foreground/40";

export function LmStudioLocalConfigFields({
  section,
  isCreate,
  values,
  set,
  config,
  eff,
  mark,
}: AdapterConfigFieldsProps) {
  const adapterValues = values?.adapterSchemaValues ?? {};
  const baseUrl = isCreate
    ? String(adapterValues.lmstudioBaseUrl ?? DEFAULT_LMSTUDIO_BASE_URL)
    : eff("adapterConfig", "baseUrl", String(config.baseUrl ?? DEFAULT_LMSTUDIO_BASE_URL));
  const timeoutSec = isCreate
    ? Number(adapterValues.lmstudioTimeoutSec ?? DEFAULT_LMSTUDIO_TIMEOUT_SEC)
    : Number(eff("adapterConfig", "timeoutSec", Number(config.timeoutSec ?? DEFAULT_LMSTUDIO_TIMEOUT_SEC)));

  return configFieldsForSection(section, (
    <>
      <Field
        label="LM Studio server URL"
        hint="The Paperclip server sends requests to this address. Use a URL reachable from that server."
      >
        <DraftInput
          value={baseUrl}
          onCommit={(value) =>
            isCreate
              ? set!({
                  adapterSchemaValues: {
                    ...adapterValues,
                    lmstudioBaseUrl: value.trim() || DEFAULT_LMSTUDIO_BASE_URL,
                  },
                })
              : mark("adapterConfig", "baseUrl", value.trim() || DEFAULT_LMSTUDIO_BASE_URL)
          }
          immediate
          className={inputClass}
          placeholder={DEFAULT_LMSTUDIO_BASE_URL}
        />
      </Field>
      <Field
        configSection="runPolicy"
        label="Request timeout (seconds)"
        hint="Defaults to 600 seconds. Set to 0 to wait without a timeout."
      >
        {isCreate ? (
          <input
            type="number"
            min={0}
            max={86400}
            className={inputClass}
            value={timeoutSec}
            onChange={(event) =>
              set!({
                adapterSchemaValues: {
                  ...adapterValues,
                  lmstudioTimeoutSec: Number(event.target.value),
                },
              })
            }
          />
        ) : (
          <DraftNumberInput
            value={timeoutSec}
            onCommit={(value) => mark("adapterConfig", "timeoutSec", value)}
            immediate
            className={inputClass}
          />
        )}
      </Field>
    </>
  ));
}
