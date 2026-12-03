import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Private JSON files next to `microvac.yml` (mode 0600), for the Microvac
 * config stores: the fork adds no table to the upstream schema.
 */

/** The parsed file, or null when it does not exist. */
export async function readJsonFile<T>(filename: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(filename, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Replaces the file atomically, readable by its owner only. */
export async function writePrivateJsonFile(filename: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(filename), { recursive: true });
  const temporary = `${filename}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  await chmod(temporary, 0o600);
  await rename(temporary, filename);
}

/** Runs file mutations one after the other. */
export class SerialQueue {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task, task);
    this.tail = result.catch(() => undefined);
    return result;
  }

  /** Resolves once every queued task settled. */
  idle(): Promise<void> {
    return this.tail.then(() => undefined, () => undefined);
  }
}
