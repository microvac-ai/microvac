/** The page module loader `dsh-client-modules` installs; `client.js` registers through it. */
interface Window {
  __ModuleLoader__: { load(row: { id: string; factory(require: (id: string) => unknown): unknown }): void };
}
