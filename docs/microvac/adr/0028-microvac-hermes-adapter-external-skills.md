# 28. Microvac's own Hermes adapter, with an external skills directory per agent

- Status: accepted
- Date: 2026-12-08
- Supersedes: [ADR 0027](0027-hermes-profile-shared-by-companies.md)
- Source: company-os ADR 0028 (companies and interim agents); the first Nefald runs

## Context

company-os ADR 0028 lets several companies hire the same Hermes profile. The upstream adapter `@paperclipai/hermes-paperclip-adapter` (`packages/adapters/hermes`) links each Microvac skill into the profile's own `skills/` directory, one link per skill name. Two companies hiring one profile want two different targets for the same link. ADR 0027 let the company that runs take the link back: it unblocked Nefald, but two runs of one profile for two companies at the same moment still read each other's skills, and Hermes Desktop on that profile saw the skills of whichever company ran last.

Hermes already reads extra skill folders: `skills.external_dirs` in a profile's `config.yaml`, with `${VAR}` expansion; an unset variable drops the entry.

## Decision

1. **A Microvac Hermes adapter.** `packages/microvac-hermes-adapter` (`@microvac/hermes-adapter`) is a copy of the upstream adapter that the kernel loads instead of it (same plugin id `hermes-adapter`, same adapter types `hermes_local` and `hermes_gateway`). The upstream package stays in the tree untouched, so upstream catch-ups merge into it as before; porting an upstream change to the Microvac copy is a deliberate step.
2. **One skills directory per hired agent.** Before each run the adapter links the agent's desired Microvac skills into `<instance>/hermes-skills/<agentId>/` and sets `MICROVAC_SKILLS_DIR` to that directory in the run's environment. Nothing Microvac owns is written into the profile.
3. **The profile opts in once.** Its `config.yaml` lists the variable:

   ```yaml
   skills:
     external_dirs:
       - ${MICROVAC_SKILLS_DIR}
   ```

   A run on a profile without this line fails at start with that snippet in the log, rather than running without its Microvac skills.
4. **Old links leave the profile.** The adapter removes from the profile's `skills/` the links earlier versions wrote (symlinks into the instance, and links to a bundled `skills/<name>` directory under a Microvac skill name). Real directories and the user's other links stay.

## Consequences

- A profile runs for several companies at the same time; each run reads its own agent's directory.
- Hermes Desktop on a hired profile sees only the profile's own skills.
- On a name clash, Hermes keeps the profile's own skill and ignores the external one. Do not give a profile skill the name of a Microvac skill.
- Every Hermes profile hired by a company needs the `external_dirs` line before its next run.
- ADR 0027's takeover code (`shared-profile-skills.ts`) is gone from the Microvac adapter; it stays in the upstream copy, which the kernel no longer loads.
