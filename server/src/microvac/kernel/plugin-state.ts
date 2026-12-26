import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/** A plugin's state for one company; its shape belongs to the plugin. */
export type PluginState = Record<string, unknown>;

/** The state of one plugin, per company, in a private JSON file next to `microvac.yml`. */
export class PluginStateStore {
  private data: { companies: Record<string, PluginState> } | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly filename: string) {}

  async read(companyId: string): Promise<PluginState | null> {
    await this.queue;
    return (await this.load()).companies[companyId] ?? null;
  }

  /** Serialized read-modify-write, replaced atomically; a `change` that throws writes nothing. */
  update(companyId: string, change: (state: PluginState | null) => PluginState): Promise<PluginState> {
    const run = this.queue.then(async () => {
      const data = await this.load();
      const next = change(data.companies[companyId] ?? null);
      const written = { companies: { ...data.companies, [companyId]: next } };
      await mkdir(path.dirname(this.filename), { recursive: true });
      const temp = `${this.filename}.${process.pid}.tmp`;
      await writeFile(temp, `${JSON.stringify(written, null, 2)}\n`, { mode: 0o600 });
      await chmod(temp, 0o600);
      await rename(temp, this.filename);
      this.data = written;
      return next;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async load() {
    if (this.data) return this.data;
    try {
      const parsed = JSON.parse(await readFile(this.filename, "utf8")) as { companies?: unknown };
      const companies = parsed.companies && typeof parsed.companies === "object" ? (parsed.companies as Record<string, PluginState>) : {};
      this.data = { companies };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      this.data = { companies: {} };
    }
    return this.data;
  }
}
