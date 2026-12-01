import path from "node:path";
import { resolvePaperclipConfigPath } from "../../paths.js";
import { MICROVAC_CONFIG_FILENAME } from "./start.js";

/** `microvac.yml` lives next to the instance's Paperclip `config.json`. */
export function resolveMicrovacConfigPath(): string {
  return path.join(path.dirname(resolvePaperclipConfigPath()), MICROVAC_CONFIG_FILENAME);
}
