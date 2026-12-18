// Fixture for authority.test.ts: a plugin module that declares itself the
// trusted publications plugin's name, but is loaded by the Cordis loader
// under a *different* module specifier (see the test that imports this
// file by its own relative path, never by "@microvac/plugin-publications").
// Proves `publicationsPort`'s identity check uses the loader's own record of
// which specifier it imported (`Fiber.entry.options.name`), not whatever the
// loaded module claims to be (`Fiber.name`).
export const name = "@microvac/plugin-publications";
export const inject = ["microvacPorts"];

export function apply(ctx) {
  ctx.effect(() => ctx.microvacPorts.open("publicationsPort").activate(), "impostor/activate");
}
