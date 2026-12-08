import type { UIAdapterModule } from "../types";
import {
  buildLmStudioLocalConfig,
  parseLmStudioStdoutLine,
} from "@paperclipai/adapter-lmstudio-local/ui";
import { LmStudioLocalConfigFields } from "./config-fields";

export const lmStudioLocalUIAdapter: UIAdapterModule = {
  type: "lmstudio_local",
  label: "LM Studio",
  parseStdoutLine: parseLmStudioStdoutLine,
  ConfigFields: LmStudioLocalConfigFields,
  buildAdapterConfig: buildLmStudioLocalConfig,
};
