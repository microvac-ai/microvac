# Run settings

Run settings are the model, reasoning effort and options an issue sets for
its own runs. They live in `issues.assignee_adapter_overrides.adapterConfig`
and are merged over the agent's adapter config for that issue's runs only.
The agent's config is never written.

## Run settings catalog

An adapter declares what an issue may choose in `ServerAdapterModule.runSettings`
(`AdapterRunSettingsCatalog`, `packages/adapter-utils`):

- `effortKey`: the adapter config key that holds the effort.
- `efforts(model)`: the effort levels offered for a model (`""` is the agent's
  default model).
- `modelScopedKeys`: agent keys tied to the agent's model. An issue that picks
  another model without setting them runs without them.

Hermes declares `reasoningEffort` with the `hermes chat --reasoning` levels and
`provider` as model-scoped (`packages/adapters/hermes/src/shared/run-settings.ts`).
The adapter turns the effort into `--reasoning <level>`; a reasoning flag in
`extraArgs` is dropped so the issue's choice wins.

The UI reads catalogs from `ui/src/microvac/run-settings/catalogs.ts`: an
adapter listed there gets the composer and issue properties pickers from its
catalog. Adapters not listed keep their hand-written tables.

## Server

`server/src/microvac/task-run-overrides.ts` owns the rules:

- `resolveTaskRunConfig` merges run settings over the agent config. Every key
  may be set by default; `MICROVAC_TASK_OVERRIDE_KEYS` (comma-separated keys,
  default `*`) restricts them. Upstream guards (issue validator, workspace
  command authorization) still apply first.
- `overridesAfterReassignment`: an issue reassigned through the API to an agent
  on another adapter, without new run settings, drops them.
- `runSettingsTrace`: the model and effort the run hands to its adapter are
  recorded on the run's context snapshot as `paperclipRunSettings`
  (`{ model, effort, effortKey }`), shown in the run detail.
