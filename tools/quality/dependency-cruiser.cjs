// Architecture rules of the server. See server/src/modules/README.md.
// Each comment tells why the rule exists and how to correct a violation.
const SRC = "^server/src/";
const MODULES = `${SRC}modules/`;
const DATABASE =
  "(^|node_modules/)(@paperclipai/db|drizzle-orm|embedded-postgres|postgres)(/|$)|^packages/db/";

/** Only these files may use the agent configuration transaction. */
const CONFIGURATION_TRANSACTION_CALLERS = [
  "modules/external-agents/muse",
  "modules/external-agents/dot",
  "services/secret-proposals",
  "services/connection-intents",
  "services/dot-runner-broker",
  "services/public-mcp/oauth",
  "services/agent-profile-avatar",
  "services/agent-instruction-revisions",
  "services/company-skills",
  "services/agent-file-store",
];

/** @type {import("dependency-cruiser").IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "domain-no-database",
      severity: "error",
      comment:
        "Why: a business rule must be readable and testable without a database. Fix: pass the data as arguments, and move the query to adapters/.",
      from: { path: `${MODULES}[^/]+/domain/` },
      to: { path: DATABASE },
    },
    {
      name: "domain-no-node-runtime",
      severity: "error",
      comment:
        "Why: a business rule must not depend on files, processes or the network. Fix: do the I/O in adapters/ and pass the result to the domain.",
      from: { path: `${MODULES}[^/]+/domain/` },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "domain-no-outer-layer",
      severity: "error",
      comment:
        "Why: dependencies go adapters -> application -> domain, never back. Fix: move the shared rule into domain/, or pass the value as an argument.",
      from: { path: `${MODULES}[^/]+/domain/` },
      to: { path: `^server/src.*/(services|routes|adapters)/|${MODULES}[^/]+/application/` },
    },
    {
      name: "application-no-database",
      severity: "error",
      comment:
        "Why: a use case says what happens, not how it is stored. Fix: declare a port in application/ and implement it in adapters/.",
      from: { path: `${MODULES}[^/]+/application/` },
      to: { path: DATABASE },
    },
    {
      name: "application-no-outer-layer",
      severity: "error",
      comment:
        "Why: a use case must work with any adapter. Fix: declare a port in application/ and connect the implementation in the module index.ts.",
      from: { path: `${MODULES}[^/]+/application/` },
      to: { path: `^server/src.*/(services|routes|adapters)/` },
    },
    {
      name: "application-no-http-errors",
      severity: "error",
      comment:
        "Why: a use case does not know that HTTP exists. Fix: throw an application error and translate it in the route or service that calls the module.",
      from: { path: `${MODULES}[^/]+/application/` },
      to: { path: `${SRC}errors\\.ts$` },
    },
    {
      name: "module-entry-point-from-outside",
      severity: "error",
      comment:
        "Why: a module can change its internals only if nobody depends on them. Fix: import the module index.ts, and export there what you need.",
      from: { path: SRC, pathNot: MODULES },
      to: {
        path: `${MODULES}[^/]+/`,
        pathNot: `${MODULES}[^/]+/(index|company-deletion|configuration)\\.ts$`,
      },
    },
    {
      name: "module-entry-point-between-modules",
      severity: "error",
      comment:
        "Why: a module can change its internals only if nobody depends on them. Fix: import the other module index.ts, and export there what you need.",
      from: { path: `${MODULES}([^/]+)/` },
      to: { path: `${MODULES}[^/]+/`, pathNot: [`${MODULES}$1/`, `${MODULES}[^/]+/index\\.ts$`] },
    },
    {
      name: "company-deletion-entry-point",
      severity: "error",
      comment:
        "Why: one service owns the order of a company deletion. Fix: call services/company-deletion.ts.",
      from: { path: SRC, pathNot: [MODULES, `${SRC}services/company-deletion\\.ts$`] },
      to: { path: `${MODULES}[^/]+/company-deletion\\.ts$` },
    },
    {
      name: "configuration-entry-point",
      severity: "error",
      comment:
        "Why: a configuration change must invalidate the agent verification in the same transaction. Fix: use the agent-lifecycle index.ts commands.",
      from: { path: SRC, pathNot: [MODULES, `${SRC}services/agent-configuration-transaction\\.ts$`] },
      to: { path: `${MODULES}[^/]+/configuration\\.ts$` },
    },
    {
      name: "configuration-transaction-callers",
      severity: "error",
      comment:
        "Why: this transaction is reserved for the workflows listed in doc/AGENT-LIFECYCLE.md. Fix: use the agent-lifecycle index.ts commands.",
      from: {
        path: SRC,
        pathNot: `${SRC}(${CONFIGURATION_TRANSACTION_CALLERS.join("|")})\\.ts$`,
      },
      to: { path: `${SRC}services/agent-configuration-transaction\\.ts$` },
    },
    {
      name: "agent-lifecycle-uses-ports",
      severity: "error",
      comment:
        "Why: agent-lifecycle must not depend on the services that call it. Fix: receive the integration through a port of the module.",
      from: { path: `${MODULES}agent-lifecycle/` },
      to: { path: `^server/src.*/(services|routes)/` },
    },
  ],
  options: {
    doNotFollow: { path: ["node_modules", "^packages/"] },
    exclude: { path: "\\.(test|spec)\\.tsx?$|/dist/" },
    tsPreCompilationDeps: true,
  },
};
