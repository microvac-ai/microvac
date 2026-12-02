import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { MicrovacConfigChange } from "@paperclipai/shared";

/**
 * The configuration journal (ADR 0013): numbered changes to instance
 * settings, plugin configs and the startup file, with their before and after
 * values (a secret only records that it was set or cleared). Kept in a
 * private JSON file next to `microvac.yml` (mode 0600), like the push store,
 * so the fork adds no table to the upstream schema.
 */

export const CONFIG_JOURNAL_FILENAME = "microvac-config-journal.json";

/** Oldest entries are dropped past this many; their numbers are never reused. */
export const MAX_JOURNAL_ENTRIES = 5000;

interface JournalFile {
  next: number;
  changes: MicrovacConfigChange[];
}

export type NewConfigChange = Omit<MicrovacConfigChange, "number" | "at">;

export class ConfigJournal {
  private data: JournalFile | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    readonly filename: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Appends `changes` in order, numbering them; resolves once the file holds them. */
  append(changes: NewConfigChange[]): Promise<MicrovacConfigChange[]> {
    if (changes.length === 0) return Promise.resolve([]);
    return this.mutate((data) => {
      const at = this.now().toISOString();
      const added = changes.map((change) => ({ ...change, number: data.next++, at }));
      data.changes.push(...added);
      if (data.changes.length > MAX_JOURNAL_ENTRIES) data.changes.splice(0, data.changes.length - MAX_JOURNAL_ENTRIES);
      return added;
    });
  }

  /** Newest first; `before` pages to older entries. */
  async list(options: { limit?: number; before?: number } = {}): Promise<MicrovacConfigChange[]> {
    const data = await this.read();
    const limit = Math.max(1, Math.min(options.limit ?? 50, 500));
    return data.changes
      .filter((change) => options.before === undefined || change.number < options.before)
      .slice(-limit)
      .reverse();
  }

  async get(number: number): Promise<MicrovacConfigChange | null> {
    const data = await this.read();
    return data.changes.find((change) => change.number === number) ?? null;
  }

  private async read(): Promise<JournalFile> {
    await this.queue.catch(() => undefined);
    return this.load();
  }

  private async load(): Promise<JournalFile> {
    if (this.data) return this.data;
    let parsed: Partial<JournalFile> = {};
    try {
      parsed = JSON.parse(await readFile(this.filename, "utf8")) as Partial<JournalFile>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const changes = Array.isArray(parsed.changes) ? parsed.changes : [];
    const highest = changes.reduce((max, change) => Math.max(max, change.number), 0);
    this.data = { next: Math.max(typeof parsed.next === "number" ? parsed.next : 1, highest + 1), changes };
    return this.data;
  }

  private mutate<T>(apply: (data: JournalFile) => T): Promise<T> {
    const run = async () => {
      const data = await this.load();
      const snapshot = JSON.stringify(data);
      try {
        const result = apply(data);
        await this.save(data);
        return result;
      } catch (error) {
        this.data = JSON.parse(snapshot) as JournalFile;
        throw error;
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async save(data: JournalFile): Promise<void> {
    await mkdir(path.dirname(this.filename), { recursive: true });
    const temporary = `${this.filename}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    await chmod(temporary, 0o600);
    await rename(temporary, this.filename);
  }
}

let active: ConfigJournal | null = null;

/** The running kernel's journal, or null when no kernel runs. */
export function activeConfigJournal(): ConfigJournal | null {
  return active;
}

/** Makes `journal` the active one; returns the disposer. */
export function mountConfigJournal(journal: ConfigJournal): () => void {
  active = journal;
  return () => {
    if (active === journal) active = null;
  };
}
