# 46. Evidence from CI: show behaviour before and after

- Status: accepted
- Date: 2027-01-02
- Notes: `docs/microvac/grill-notes-human-control.md`

## Context

Agents write most of the code, and they also write the tests. In the 7 days before 2027-01-01, 54 pull requests were merged, with 54,871 added lines. One of them had a GitHub review. A green test says that a check passed. It does not show what the product does now, so a person still has to read code or test by hand.

## Decision

**1. A person judges evidence, not a diff.** Evidence is a behaviour shown before and after the change: a curve, a table of cases or a screen. The code stays available. For a risk zone (money, security, data), the person also reads the code.

**2. CI makes the evidence.** It runs the same cases on the base version and on the new version. The repository holds the cases (the inputs). It never holds the results, so no stored result exists that an agent can approve silently.

The pipeline keeps its rule "no CI artifacts" (`quality-release.yml`). CI publishes the evidence as text and JSON in the output of a check run on the pull request, and Microvac reads it there. Screens need another store: that choice is open.

**3. The agent announces first.** Before it writes code, the agent states which behaviours will change. CI compares the announced changes with the observed ones. Each difference is a surprise, in both directions: a change that nobody announced, or an announced change that does not appear.

**4. The author does not choose the cases.** A second agent chooses them. It reads the request and the grill, not the code. Antoine can add cases.

**5. Each project has an approval mode.**

| Mode | Merge into `rc` | What the person does |
| --- | --- | --- |
| `before` | Waits until the person accepts the evidence | Accepts or refuses |
| `after` (default, as today) | Happens alone when CI is green. Exception: a surprise in a risk zone waits | Sees the evidence, surprises first, and can ask for a correction later. Accepts or refuses the surprises in a risk zone |

Microvac uses `after`.

**6. A refusal starts a short grill.** The work is redone after it, and the refused behaviour becomes a checked case.

**7. Work that changes a behaviour is not done without evidence.** The evidence is a work product of the task, in an open file format. Microvac displays it. Hermes and Claude Code can read the same files.

## First replay

Commit `22ce445e14` changed 6 files (233 lines added, 49 removed). We ran the budget rules before and after it on the same 400 cases: 16 configurations, and spend from 0 % to 120 %. Four cases changed, all in one configuration: hard stop on, unpriced usage blocked, a cost without a price, warnings on.

```
spend      0 %             80 %  100 %  120 %
before     SSSSSSSSSSSSSSSSBBBBSSSSS     S = stop, B = stop and warning
after      SSSSSSSSSSSSSSSSSSSSSSSSS
```

The commit title announced this change, so there is no surprise. Both versions were built and run in less than one second.

## State on 2027-01-02

CI compares the business rules on every pull request: the budgets, and the rules that four refactors moved (`tools/evidence/README.md`). The choice comes from a replay of 15 merged commits. The evidence was useful for rules, and not enough for screens and services.

Three parts of the decision are not done:

- A surprise in a risk zone does not wait for a person. It is shown, and does not block.
- CI publishes the text, not the JSON: nothing reads the JSON yet.
- Microvac does not display the evidence on the task.

## Limits

- The replay is easy because both versions export the same pure functions. Services and screens need another way to run the cases. Nobody has measured the CI time for them.
- In this first replay, the author of the replay knew the code. Decision 4 is not tested yet.
- A case that nobody chose stays invisible. Evidence does not replace the proofs of ADR 0045.
- The repository is public, and so are the files of its CI runs. The cases must hold no private data.
- In the `after` mode, an announced change in a risk zone merges alone, and so does a surprise outside the risk zones.

## Alternatives

- **Approved snapshots in the repository:** the agent that changes the code can also accept the new snapshot.
- **A second LLM that approves:** it reduces the work, but the person still sees nothing.
- **Block every pull request:** at most 27 of the 54 would have waited for one person, before surprises.
