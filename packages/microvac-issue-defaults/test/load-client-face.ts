import { readFileSync } from "node:fs";
import vm from "node:vm";

export type Policy = "unassigned" | "last-used" | "primary-agent";
export type Status = "todo" | "backlog";
export type Context = { recent: string; primary: string };
export type Handler = (value: string, context: Context) => string;

export interface ClientFace {
  name: string;
  inject: string[];
  POLICIES: Policy[];
  STATUSES: Status[];
  Config?: unknown;
  apply(
    ctx: { hooks: { register(name: string, handler: Handler): () => void } },
    config: { policy?: { get(): Policy | undefined }; status?: { get(): Status | undefined } },
  ): void;
}

const source = readFileSync(new URL("../src/client.js", import.meta.url), "utf8");

/**
 * Runs `src/client.js` the way the page does: the file calls the page module
 * loader once, and the loader calls its factory.
 * @returns the client face, and the module ids it registered.
 */
export function loadClientFace(): ClientFace & { ids: string[]; required: string[] } {
  const rows: { id: string; factory(require: (id: string) => unknown): ClientFace }[] = [];
  vm.runInNewContext(source, { window: { __ModuleLoader__: { load: (row: (typeof rows)[number]) => void rows.push(row) } } });
  const required: string[] = [];
  const face = rows[0]!.factory((id) => void required.push(id));
  return Object.assign(face, { ids: rows.map((row) => row.id), required });
}
