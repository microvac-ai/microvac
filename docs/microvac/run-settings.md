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

### Hermes model choice

A Hermes agent's `allowedModels` setting (all models, or a list of
`provider:model` / bare model entries) bounds every model its runs may use.
`hermes_local` lists the models the Hermes install configures (root and
profile `config.yaml`: defaults, `fallback_providers`, `model_aliases`) for the
pickers. Each run starts on the first allowed model among the issue's model,
the agent's model, the profile default and the profile's fallbacks, passed as
`-m`/`--provider` for that session; the Hermes profile is never written.
Skipped models are logged as warnings; with none allowed the run fails with
`hermes_model_not_allowed` before Hermes starts. `allowedModels` is read from
the agent's own config, so an issue's run settings cannot widen it.

Hermes still falls back along the profile's chain during a run. Afterwards the
adapter reads the session's real model from the profile's `state.db`
(read-only): a switch is a warning, a switch outside `allowedModels` fails the
run, which is not replayed. The forbidden model may already have answered:
blocking it up front would mean writing the profile. Code:
`packages/adapters/hermes/src/server/microvac/{model-policy,hermes-profile-models,run-model}.ts`.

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
- Task modes (`server/src/microvac/task-modes/run-settings.ts`, ADR 0031): a
  mode filling the `runSettings` hook (the Wayfinder plugin's `modelByMode`)
  writes its model, effort and provider on a task created in, or switched to,
  it, unless the task already has a model or an effort; a reassignment that
  dropped them writes the mode's back. Task routing then treats them as set:
  it neither asks for nor replaces them.
- `runSettingsTrace`: the model and effort the run hands to its adapter are
  recorded on the run's context snapshot as `paperclipRunSettings`
  (`{ model, effort, effortKey }`), shown in the run detail.
