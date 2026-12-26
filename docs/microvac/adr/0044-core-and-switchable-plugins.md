# 44. A small core, and plugins that can be switched off

- Status: accepted
- Date: 2026-12-26
- Amends: ADR 0001 (what stays in the core), ADR 0043 (where the code of a plugin lives)
- Amended by: ADR 0045 (the structure inside a feature)

## Context

ADR 0001 says that everything is a plugin, but it does not say what must stay. Nine of the 22 `packages/microvac-*` plugins keep code outside their package, in `server/src/microvac/<name>/` or in the UI. A plugin is on or off for the whole instance, never for one company. No rule stops a plugin from reading the database of the core.

## Decision

Three patterns, one for each level:

- **Application: microkernel.** A small core that is always on, and plugins around it.
- **Between plugins: modular monolith.** One server process. Each plugin has one entry point.
- **Inside a plugin: hexagonal** (`domain/`, `application/`, `adapters/`), only when the plugin has real business rules.

**The core** is tasks, agents, runs, sign-in, permissions, decisions, secrets and projects. Everything else becomes a plugin. Chat becomes a plugin too, but late, because it is large.

Rules for a plugin:

1. **Activation.** The instance installs a plugin. Each company can then switch it off for itself.
2. **Data.** A plugin that is off keeps its data, hidden. A separate action deletes the data.
3. **Dependencies.** A plugin can need another plugin only if it declares it. Before a plugin is switched off, Microvac lists the plugins that will stop too and asks for a confirmation.
4. **Code.** Screens, rules, routes and tables live in the package of the plugin. This is mandatory for a new plugin. The nine old ones move step by step.
5. **Access to the core.** A plugin reads and changes core data only through the ports of the kernel (`microvacPorts`). It never imports the database or the server.
6. **Failure.** A plugin declares if it is critical. If a critical plugin fails, the action is blocked. If another plugin fails, the core continues without it. The user is told in both cases. A plugin that the user switched off never blocks an action.
7. **Stop.** When a plugin is switched off, its work in progress finishes and nothing new starts.

## Order

1. Boundary rules in analysis (`pnpm check:analysis`). Antoine approves their promotion to blocking.
2. Sales, to prove the model on a plugin that already exists.
3. Budgets, the first feature taken out of the core.

## Consequences

- The kernel needs ports for what plugins use today by direct import. A port is a contract: a change to it is a change for every plugin.
- Each plugin must work with only a part of the companies.
- Rule 1 is built for the plugins that use `corePort`: their routes and pages stop for a company that switched them off. The other plugins are still on or off for the whole instance.
- Rule 7 is built for requests only. A plugin with background work must also check the choice of each company.
- Rule 2 is built for the state file of a plugin that uses `corePort`. A plugin with its own tables must also delete its rows.
- Rules 3 and 6 are not built yet. This ADR is the target, not a description of the current code.
