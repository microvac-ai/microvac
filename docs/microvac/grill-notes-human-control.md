# Grill notes — human control of AI-made software

Source request (2027-01-01, Antoine): AI writes a lot of code; the limits are now (1) trust in that code, because AI also writes the tests and nobody sees what they check, and (2) too many parallel conversations to follow. He wants a macro view, decisions, approvals and **produced results**, with the task tree kept for deep dives. Tests should give visual results with business meaning, readable in the PR. Steering message: nobody has solved this; we should recombine existing approaches and invent what is missing. Contexts of use: Microvac, Hermes Agent, and Claude Code at his job.

## Facts established before round 1

Measured on 2027-01-01 with `microvac issue list` and, for each finished task, `work-products`, `interactions` and `comments` (4 companies; the MON list returned exactly 500 rows, so older MON tasks may be missing).

- Open now: 31 tasks, 9 of them roots.
- Finished in 7 days: 81 tasks, 30 of them roots.
- Work products on those 81: none on 61, pull request only on 13, an artifact on 7. On the 30 roots: none on 28, pull request only on 2, no artifact.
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
