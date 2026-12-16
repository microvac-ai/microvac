import { readFileSync } from "node:fs";
import type { MicrovacHermesAdapterActor } from "@paperclipai/shared";
import { SerialQueue, writePrivateJsonFile } from "../config/json-file.js";

/**
 * On/off state of the Hermes adapter plugin (ADR 0008 / ADR 0011), in a
 * private JSON file next to `microvac.yml` (mode 0600), like the other
 * Microvac instance stores. Read synchronously from memory so the kernel can
 * decide, before `await`-ing anything, whether to mount the adapter's fibers
 * ahead of the legacy Paperclip server.
 */

export const HERMES_ADAPTER_STORE_FILENAME = "hermes-adapter.json";

interface StoreFile {
  enabled: boolean;
  changedAt: string | null;
  changedBy: MicrovacHermesAdapterActor | null;
}

const DEFAULT_FILE: StoreFile = { enabled: true, changedAt: null, changedBy: null };

function parseStoreFile(raw: unknown): StoreFile {
  if (!raw || typeof raw !== "object") throw new Error("not an object");
  const file = raw as Partial<StoreFile>;
  return {
    enabled: typeof file.enabled === "boolean" ? file.enabled : true,
    changedAt: typeof file.changedAt === "string" ? file.changedAt : null,
    changedBy: file.changedBy && typeof file.changedBy.id === "string" && typeof file.changedBy.type === "string"
      ? { type: file.changedBy.type, id: file.changedBy.id }
      : null,
  };
}

export class HermesAdapterSettingsStore {
  private data: StoreFile | null = null;
  private readonly queue = new SerialQueue();

  constructor(
    readonly filename: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Reads memory only (no I/O): safe to call synchronously at kernel boot. */
  isEnabled(): boolean {
    return this.load().enabled;
  }

  changedAt(): string | null {
    return this.load().changedAt;
  }

  changedBy(): MicrovacHermesAdapterActor | null {
    return this.load().changedBy;
  }

  /** Persists the switch; the caller mounts or unmounts the adapter's fibers. */
  setEnabled(enabled: boolean, actor: MicrovacHermesAdapterActor): Promise<{ changed: boolean }> {
    return this.queue.run(async () => {
      const current = this.load();
      if (current.enabled === enabled) return { changed: false };
      const next: StoreFile = { enabled, changedAt: this.now().toISOString(), changedBy: actor };
      await writePrivateJsonFile(this.filename, next);
      this.data = next;
      return { changed: true };
    });
  }

  private load(): StoreFile {
    if (this.data) return this.data;
    try {
      this.data = parseStoreFile(JSON.parse(readFileSync(this.filename, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        this.data = { ...DEFAULT_FILE };
      } else {
        // An unreadable file keeps the instance enabled (its established
        // state before the file broke) rather than silently turning it off.
        this.data = { ...DEFAULT_FILE };
      }
    }
    return this.data;
  }
}
