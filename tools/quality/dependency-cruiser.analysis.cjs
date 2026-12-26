// Architecture rules in analysis: they report and block nobody.
// To promote a rule, move it to dependency-cruiser.cjs (see README.md).
const { options } = require("./dependency-cruiser.cjs");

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
  ],
  options,
};
