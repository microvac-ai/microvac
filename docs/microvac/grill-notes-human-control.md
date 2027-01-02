# Grill notes — human control of AI-made software

Source request (2027-01-01, Antoine): AI writes a lot of code; the limits are now (1) trust in that code, because AI also writes the tests and nobody sees what they check, and (2) too many parallel conversations to follow. He wants a macro view, decisions, approvals and **produced results**, with the task tree kept for deep dives. Tests should give visual results with business meaning, readable in the PR. Steering message: nobody has solved this; we should recombine existing approaches and invent what is missing. Contexts of use: Microvac, Hermes Agent, and Claude Code at his job.

## Facts established before round 1

Measured on 2027-01-01 with `microvac issue list` and, for each finished task, `work-products`, `interactions` and `comments` (4 companies; the MON list returned exactly 500 rows, so older MON tasks may be missing).

- Open now: 31 tasks, 9 of them roots.
- Finished in 7 days: 81 tasks, 30 of them roots.
- Work products on those 81: none on 61, pull request only on 13, an artifact on 7. On the 30 roots: none on 28, pull request only on 2, no artifact. **Correction (round 3):** the 30 roots are not 30 subjects. 19 are runs of the same mail watch, 5 are automatic recoveries, 1 is a Vigil alert, 2 are reviews. Only 3 are real requests (MON-2119, MON-2117, MON-2114). "0 of 30 subjects" was told to Antoine in round 1 and was misleading.
- Comments on those 81: 513, about 480,000 characters (agents and system together).
- `microvac-ai/microvac`, 7 days: 54 merged PRs, 54,871 added lines, 1 PR with a GitHub review.
- Snapshot tests: 47 files of 5,170 test files in microvac; 0 in naoki-card (62 test files), tsuzuri (98), hermes-agent-os (28), skill-overlays (6).
- Hermes Desktop: up to 13 different conversations with a user message in one day (2026-12-19 and 2027-01-01).

Already in the product:

- Macro overview home: ADR 0035 (shape: delivered first, then tasks, then "what happened since last visit"), ADR 0040 (page plugin, on by default). Code: `ui/src/microvac/home`.
- `issue_work_products` has the types `preview_url`, `artifact`, `document` and the review state `needs_board_review` (`packages/shared/src/types/work-product.ts`). The model exists; agents rarely fill it.
- ADR 0045: proved business rules. "Contracts are read in review."

## Prior art

- Video he remembered: Giacomo Cavalieri, "Supercharge your Tests with Snapshot Testing", Code BEAM Europe 2024 (youtube.com/watch?v=DpakV96jeRk). The example is an interpolation function printed as an ASCII plot inside the snapshot. Not found in the chat history; matched by content.
- Matteo Vaccari, "Tests as data", martinfowler.com, 2026-11-11: developers become customers of the code; the contract moves from test code to readable test data; table of which files may change for each kind of work; mutation testing to check the tests.
- Ivett Ördög: Approved Scenarios, Approved Logs, Constrained Tests. Emily Bache: printers.
- Kent Beck with Emily Bache (youtube.com/watch?v=n5vzuQAToZE): an approval test has three outcomes, not two; his reserve is upkeep, one small change can make 100 tests ask for attention.
- QA.tech, "Proof-carrying pull requests": the author must not produce the proof; one reported case took 13 to 17 minutes per change.
- ParallelPilot, arXiv 2609.33113 (N=16): +63 % ticket throughput on short tasks, less tracking effort; no significant gain in perceived control. The authors ask for a cheap path from the overview to the evidence.

## Working thesis (not decided)

1. The unit a human checks becomes a **behaviour shown before and after**, not a diff and not a conversation.
2. The agent announces, before coding, which behaviours will change. CI compares announced and observed changes. An unannounced change is a **surprise** and goes to the human. No source found describes this exact rule; that is not proof that it is new.
3. The cockpit cannot show results that agents do not produce: the definition of done comes before the screen.

Risks: the same LLM writes code, printer and example; the author shows only the happy path; too many boards recreate the review load.

## Two examples on real code

- naoki-card `SrsService.ComputeNextReview` (879e386), ported line by line to Python because `dotnet` is not installed here. Always graded 5: 1, 6, 16, 45, 131, 393, 1218, 3898 days. The 8 existing tests check single values; none shows the sequence. The spec has no maximum interval. The picture raises a product question that the tests do not.
- microvac `warningDue` (budgets/domain/decisions.ts), run with Node. Removing the `!hardStop(policy)` guard changes two of four cases: at 100 %, and at 85 % with an unknown price, the warning is sent together with the stop. With "no behaviour change" announced, both are surprises.

## Round 1

Asked: unit a human checks; who approves a behaviour change; where the proof lives (Microvac only or portable); size of the redesign; limit on subjects in focus.

Answers:

1. Behaviour before/after, **plus the code of risk zones** (money, security, data).
2. Antoine approves surprises and new behaviours. The rest merges without him.
3. Not in the repository: « Ça me semble bizarre que ça rentre dans le dépôt. Dans la CI, ça serait mieux ». Agreed: CI produces the files and keeps them available, Microvac only displays them. [Open: with no committed snapshot, where does the "before" come from?]
4. Keep the engine, change "done", then redo the home page. Possibly the whole interface, depending on the rest of the grill.
5. **No limit** (recommendation refused): « je veux absolument pas de limites ». With a better view he limits himself and wants to put big projects aside. [Reading: no cap and no block anywhere; an action to set a subject aside is needed.]

## Facts established before round 2

- PRs merged into `rc` in 7 days: 54, of which 14 `feat`, 20 `fix`, 8 `refactor`. Days with the most `feat`: 8 on 2026-12-26.
- PRs touching a risk zone, by file path (rough regex, tests and docs excluded): money 5, security 4, data 6, at least one zone 13. So at most 27 of 54 would have asked for Antoine, before surprises. The number of surprises is unknown.
- CI: `quality-release` takes 6 to 17 min on the last 20 green PR runs, most of them 7 to 8. The repository stores 0 CI artifacts today and is public; naoki-card and tsuzuri are private.
- Project pause and snooze exist (ADR 0030) and stop the work. Decision snooze only hides the card. Nothing sets aside one subject inside a project.

Settled without asking (to confirm in the synthesis): the "before" comes from CI, which runs the same examples on the base version and on the new one. No reference file in the repository, so nothing an LLM can approve silently. Unproven: the CI time this adds. Files attached to CI runs of a public repository can be downloaded by other people, so examples must hold no private data.

Naming: "proof" already means the Dafny proofs of ADR 0045, and "announcement" already means product announcements. The glossary uses **Evidence** and **Announced change**.

## Round 2

Asked: who chooses the examples; when a new behaviour is approved; pace of approvals; what setting a big piece of work aside does; unit of the macro view.

Answers:

1. A second agent that does not see the code chooses the examples; Antoine can add cases.
2. « il y a le grill sur la partie avant qui permet de détecter et de préparer les cas limites. Et oui je suis d'accord pour l'après, sur le résultat réel aussi ». [Reading: approval once, after, on the real result. The grill before the work is where edge cases come from, so its cases go to the second agent.]
3. One queue grouped by subject; a notification only when urgent.
4. « c'était surtout de le mettre en pause dans ma tête […] je veux bien que ça reste visible, mais en bas et en gris. La réponse d'Em me plaît bien ». [Reading: "d'Em" = option D. Setting aside changes the display only: grey, at the bottom. Agents continue.]
5. Unresolved: « je sais pas trop si on devrait être sur un objectif ou un sujet. Creusons encore la question ensemble ». A developer has a ticket, which is an objective with subjects, or a subject. [Next: show the same real day by subject, by objective and by delivered result.]

## Facts established before round 3

- A root task is not a subject. MON-2118 is its own root but continues MON-2093 (Publications, planning page). Routines and automatic recoveries also create roots. The 9 open roots are about 6 subjects.
- Goals exist but the links are not reliable: 43 of the 119 MonniTeam roots read have a goal, 105 have a project. MON-2119 (quota reading of Hermes agents) is linked to "Personal branding". No goal covers Microvac itself. MonniTeam has 9 active goals, several with no task.
- Waiting for Antoine: a pending question card on NEF-8, MON-1905 assigned to him, KWS-3 with his name in the title.

Proposed test: if Antoine can say "yes, this is good" once, it is a **subject**. If it gets closer over time and is measured, it is an **objective**.

- Pilot candidates, merged PRs in 30 days: microvac 484 (198 `feat`), engawa 32 (16 `feat`, last on 2026-12-15), tsuzuri 10 (1 `feat`), naoki-card 2 (0 `feat`, last on 2026-12-15). Microvac already has pure decision functions in `server/src/modules/*/domain` (2,130 lines), which can be shown as tables of cases without a browser.

## Round 3

Asked: subject and objective; how a task joins a subject; routines and recoveries in the macro view; where delivered results show; pilot project.

Answers:

1. One line per subject, grouped by objective.
2. The agent attaches a new task to a subject by itself and says so; Antoine corrects when needed.
3. Routines and automatic recoveries stay **visible, in a separate area at the bottom** (recommendation to hide them refused).
4. The latest result on each subject, plus a "since your last visit" block.
5. Pilot: Microvac, starting with the budget rules.

## Facts established before round 4

- **Correction:** the pilot was recommended because "484 merged PRs give enough cases". Those PRs cover all of Microvac. `server/src/modules/budgets/domain` has 2 commits in its whole history, both on 2026-12-26. Told to Antoine before round 4.
- In 30 days, 140 commits touch 97 files of pure logic (rough filter: no database, clock, network or React import). No single rule file changes often: `publication-content-stages.ts` has 4 commits for 21 functions.
- A replay on merged PRs gives a surprise count without waiting for new work. `22ce445e14` is a real behaviour change in the budget rules and can be the first case.
- The home page already has a "last visit" filter (`HOME_DASHBOARD_SINCE_VALUES`, `allCompaniesHomeLastVisitedAt`).
- A task already has `goalId` and `parentId`. No field links two root tasks to one subject.

Settled without asking (told to Antoine): "urgent" means production down, a security hole, or a deadline today.

## Round 4

Asked: pilot after the correction; what waits while an approval is pending; what a refusal does; which conversations enter the macro view; how we know that it works.

Answers:

1. Replay past PRs, budget rules first, then switch to new PRs.
2. « un réglage par projet sur la façon de faire ». At work: « valider le truc de CI avant de passer vers la RC ». For Microvac: « que tout avance tout seul et […] que moi, j'aie les visualisations de ce qui avance et le pouvoir de demander une correction a posteriori ». [Reading: two approval modes per project. This replaces round 1, answer 2, for projects in the "after" mode: there, surprises and risk zones also advance, and are shown first.]
3. A refusal starts a new grill before the work is redone; ideally it becomes a checked case.
4. Microvac and Hermes together; a separate local version at work.
5. One success criterion, out of four offered: he no longer asks "where are we".

## After round 4

- First replay done on `22ce445e14`: 400 cases, 4 changed, all in one configuration (80 % to 95 % of spend, hard stop on, unpriced usage blocked, a cost without a price, warnings on). Announced by the commit title. Both versions built and run in less than one second.
- The success criterion is about following the work, and the pilot is about trust: the pilot cannot move the criterion. In Hermes he asked "where are we" 4 times in a month; at work he says 3 or 4 times a day.
- Written as proposed: ADR 0046 (evidence from CI) and ADR 0047 (macro view by subject).

## Go (2027-01-02)

- Order chosen by Antoine: replay and Microvac home page first, then the local version for work. The recommendation was the local version before the home page.
- Microvac: everything advances alone, **except a surprise about money, security or data**, which waits for him.
- ADR 0046 and ADR 0047 are accepted.
