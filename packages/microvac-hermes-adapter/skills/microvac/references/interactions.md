# Interactions and review decisions

An interaction is a card in the issue thread that records a typed answer and
wakes the assignee. A card records an answer only; it never grants a permission
for what you do next.

After `interaction:create`, check the output shows the card as pending. Then set
the issue to `in_review`, keep yourself as assignee, and comment what answer you
need. If the create failed, fix the payload; do not claim to be waiting.

Placeholders such as `<issueId>` and `<revisionId>` in these payloads are UUIDs
(the `id` fields from `--json` output), not identifiers like `MON-12`.

## Pick the smallest kind

| Kind | Use for |
| --- | --- |
| `ask_user_questions` | A few typed questions: text, single or multi select. |
| `request_confirmation` | One yes/no decision, such as accepting a plan revision. |
| `request_checkbox_confirmation` | Choose any subset of a known list, then confirm. |
| `request_item_verdicts` | Approve / reject / defer each item of a known list. |
| `suggest_tasks` | Propose tasks; accepted ones become real tasks. |

## Who answers

- Omit `resolverPolicy` for normal cards: anyone eligible may answer.
- `human_only` when a person must decide (scope, missing permission).
- `not_creator` for an independent review.
- `addresseeAgentId` (and no `resolverPolicy`) to ask one named agent.
- Omit `addresseeUserId` unless one specific person must answer; never guess ids.

## Text question

```json
{"kind":"ask_user_questions","idempotencyKey":"questions:<issueId>:detail:v1",
 "resolverPolicy":"human_only","continuationPolicy":"wake_assignee",
 "payload":{"version":1,"questionSet":{"schema":"paperclip.question_set.v1",
  "questions":[{"id":"detail","prompt":"What should I know?","answerMode":"text","required":true}]}}}
```

## Choice question

Offer at least two real choices. `customAnswer` adds a free-text option.

```json
{"kind":"ask_user_questions","idempotencyKey":"questions:<issueId>:target:v1",
 "resolverPolicy":"human_only","continuationPolicy":"wake_assignee",
 "payload":{"version":1,"questionSet":{"schema":"paperclip.question_set.v1",
  "questions":[{"id":"target","prompt":"Where should this ship first?","answerMode":"single_select",
   "required":true,"customAnswer":{"enabled":true},
   "options":[{"id":"staging","label":"Staging"},{"id":"prod","label":"Production"}]}]}}}
```

## Plan confirmation

```json
{"kind":"request_confirmation","idempotencyKey":"confirmation:<issueId>:plan:<revisionId>",
 "continuationPolicy":"wake_assignee",
 "payload":{"version":1,"prompt":"Accept this plan?","acceptLabel":"Accept plan",
  "rejectLabel":"Request changes","rejectRequiresReason":true,
  "rejectReasonLabel":"What needs to change?","supersedeOnUserComment":true,
  "target":{"type":"issue_document","issueId":"<issueId>","key":"plan","revisionId":"<revisionId>"}}}
```

Include the target and version in the idempotency key. With
`supersedeOnUserComment`, a later user comment expires the card: revise and ask
again if you still need approval.

## When the answer arrives

Read the result and who answered. A clear answer from the requester can change
the scope: do the new work without asking again. Ask again only for a real
remaining ambiguity.

## Review and approval stages

If the issue is `in_review` with an `executionState` and `currentParticipant`
is you, decide through the normal update:

- Approve: `microvac issue update <id> --status done --comment-file -`
  (start the comment with "Approved:"). Later stages reassign automatically.
- Request changes: `--status in_progress` with a "Changes requested:" comment.

If `currentParticipant` is not you, do not touch the stage (the server answers
422).

## Formal approvals and gated tools

Spend, hiring, and other governed actions use approvals, not cards. When a
gated tool returns `approval_required`, do not retry it: finish other work, set
`in_review`, and end the run. The wake after the decision tells you whether the
call already ran; if it ran, use that result and do not call the tool again.
