# 27. A Hermes profile shared by several companies

- Status: superseded by [ADR 0028](0028-microvac-hermes-adapter-external-skills.md)
- Date: 2026-12-08
- Source: company-os ADR 0028 (companies and interim agents), first run of the Nefald company

## Context

company-os ADR 0028 makes a Hermes profile a skill that several companies hire: the Nefald company (NEF) hires Haruki, Miyu, Sakura, Kael and Noa, whose profiles MonniTeam (MON) already hires. Microvac materializes each company's runtime skills under `<instance>/skills/<companyId>/...` and links them into the profile (`<HERMES_HOME>/skills/<runtimeName>`). The profile has one link per skill name. The first NEF run found the links pointing at the MON copies and stopped: « Cannot reconcile Hermes skill "paperclipai/paperclip/complain" because …/skills/complain is occupied by another installation ». Every NEF agent failed with `adapter_failed`.

## Decision

Before linking a runtime skill, the Hermes adapter takes the link back when it points at **another company of the same instance** (same `<instance>/skills` root, a company id directory). The company that runs links its own copy. A link to anything else (a directory, a skill installed by hand, another instance) stays a conflict, as before.

The code lives in `packages/adapters/hermes/src/server/microvac/shared-profile-skills.ts`; the upstream `skills.ts` only calls it.

## Consequences

- One profile runs for several companies; the link follows the company of the last run.
- Two runs of the same profile for two companies at the same moment see the copy of the company that linked last. Bundled skills are identical between companies, so only a company skill with the same name in both companies could differ. Keep company skills with distinct names across companies that share profiles.
- Upstream changes to `reconcileHermesPaperclipSkills` keep one extra call to merge.
