// Architecture rules in analysis: they report and block nobody.
// To promote a rule, move it to dependency-cruiser.cjs (see README.md).
const { options } = require("./dependency-cruiser.cjs");

const PLUGIN = "^packages/microvac-";
/** Plugins that still keep code in the server (ADR 0044). Remove a name when its code has moved. */
const PLUGINS_IN_SERVER =
  "^server/src/microvac/(bottom-bar|daneel|pr-ci-monitor|probe-monitors|publications|sales|secret-requests|task-routing|watch-plan)/";

/** @type {import("dependency-cruiser").IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "route-no-database",
      severity: "warn",
      comment:
        "Why: a route translates HTTP, it does not decide or query. Fix: call a module index.ts that owns the query.",
      from: { path: "^server/src/routes/" },
      to: { path: "(^|node_modules/)(@paperclipai/db|drizzle-orm)(/|$)|^packages/db/", dependencyTypesNot: ["type-only"] },
    },
    {
      name: "no-circular",
      severity: "warn",
      comment:
        "Why: files in a cycle cannot be understood, tested or moved alone. Fix: move the shared part to a file that both import.",
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ["type-only"] } },
    },
    {
      name: "plugin-no-core-internals",
      severity: "warn",
      comment:
        "Why: a plugin that reads the database or the server directly skips the permissions and breaks when the core changes. Fix: use a port of the kernel (microvacPorts), and add one if it is missing. See ADR 0044.",
      from: { path: PLUGIN },
      to: { path: "(^|node_modules/)(@paperclipai/(db|server)|drizzle-orm|postgres)(/|$)|^packages/db/|^server/|^ui/" },
    },
    {
      name: "plugin-no-undeclared-plugin",
      severity: "warn",
      comment:
        "Why: Microvac must know which plugins stop when one is switched off. Fix: declare the other plugin in package.json and import its entry point only. See ADR 0044.",
      from: { path: "^packages/(microvac-[^/]+)/" },
      to: { path: "^packages/microvac-[^/]+/", pathNot: "^packages/$1/" },
    },
    {
      name: "core-no-plugin",
      severity: "warn",
      comment:
        "Why: the core must work when the plugin is off. Fix: let the plugin register itself through a hook or a port of the kernel. See ADR 0044.",
      from: { path: "^server/src/", pathNot: "^server/src/microvac/kernel/" },
      to: { path: "(^|node_modules/)@microvac/plugin-|^packages/microvac-" },
    },
    {
      name: "plugin-code-in-server",
      severity: "warn",
      comment:
        "Why: the code of a plugin that is off must not stay in the application. Fix: move the file to the package of the plugin and give it what it needs through a port. See ADR 0044.",
      from: { path: "^server/src/", pathNot: PLUGINS_IN_SERVER },
      to: { path: PLUGINS_IN_SERVER },
    },
  ],
  options: {
    ...options,
    // The blocking rules skip packages/. Here the plugins must be read too.
    doNotFollow: { path: ["node_modules", "^packages/(?!microvac-)"] },
    exclude: { path: `${options.exclude.path}|/__tests__/|^packages/microvac-[^/]+/(lib|test)/` },
  },
};
