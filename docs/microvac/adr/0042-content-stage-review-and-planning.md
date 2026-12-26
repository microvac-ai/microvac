# 42. Content is reviewed stage by stage, then planned on its own page

- Status: accepted
- Date: 2026-12-26
- Source: audit and mockup session of 2026-12-26 (answered by Antoine)
- Amends: the Publications V1 state guard (MON-1648, plan of MON-1545)

## Context

Publications V1 has the guard, the audit trail and the bulk decisions, but the operator cannot use it to judge content:

- The page shows one publication at a time, so the items of one batch cannot be compared.
- A rework request carries no comment and wakes nobody. The status changes and the work stops there.
- There is no way to refuse a content for good.
- The direct edit form replaces the whole `content` object, so saving a text drops `lotKey`, `postId` and `sourceIssue`.
- `linkedin_text_media` reviews the media before the text, although the image is made from the text.
- Any content change on an approved publication resets every approval. An agent adding the image of an approved text would send that text back to review.
- Nothing stops an agent from approving a validation phase.
- A `published` outcome needs a link, but the board client never sends one, so a post published by hand cannot be recorded.

## Decision

### Two pages, two approvals

- **Publications reviews the output of one production stage.** The question is only "is this output good?". The output can be a storyboard, a text, an image or a video. Approving moves the content to its next stage. It never authorizes a publication.
- **Planning is a separate page with its own menu entry.** A content whose stages are all approved arrives there. Setting its date is the second approval: one human action that authorizes the send and stores the date, atomically.

### Stages

Each type has an ordered list of stages. A stage is produced, then reviewed.

| Type | Stages |
| --- | --- |
| `linkedin_text` | text |
| `linkedin_text_media` | text, then media |
| `bluesky_text` | text |
| `short_video` | storyboard, then media |

One status is added for production, `in_production`. The stage being produced is the first unapproved one, so it is computed and not stored twice.

```text
draft | in_production --submit--> <stage>_review
<stage>_review --approve--> in_production (next stage) | send_authorization (no stage left)
<stage>_review --rework(comment)--> in_production (same stage)
<stage>_review --reject(comment)--> rejected
rejected --reopen--> in_production
send_authorization --plan(date)--> scheduled --outcome--> published | to_verify | failed
```

- Each content field belongs to one stage. A content write merges fields and never drops the ones it does not name.
- Writing the field of the current stage keeps the earlier approvals. Writing the field of an approved stage resets that stage and the later ones.
- Outcomes stay immutable.

### Verdicts

- Approve, rework, reject, reopen and plan are reserved to a human actor, checked by the server like the send authorization is today.
- A comment is required to rework or reject, optional to approve.
- Every verdict is stored in an append-only record: stage, publication version, decision, comment, snapshot of the reviewed content, actor, date. The page uses it to show what changed since the last comment.

### Waking the author

- A submitted batch of verdicts creates **one task per author and lot**, not one per content. It lists each content to rework with its comment, and each content whose next stage must be produced.
- The assignee is the author agent. When it is unknown (contents created by a board actor), the assignee of the source task; otherwise the task stays unassigned and task routing picks it.
- A verdict is never lost: the task is created in the transaction of the verdicts, or a scan catches up on contents in production that have no open task.

### Publishing by hand

- A channel without a connector (LinkedIn today) wakes no agent at its due date. The content shows as "to publish" on Planning, with its text to copy and a field for the published link. The link records the `published` outcome.

## Consequences

- The batch cards in Decisions stop for content. Every producer writes to Publications, including tasks created outside the weekly routine.
- The code stays where it is today. This work does not wait for the extraction of Publications into its plugin (MON-1833), which moves the result later.
- The five publications already in `send_authorization` appear on Planning without migration.

## Out of scope

- Automatic sending, whatever the channel.
- A stage editor: the stages of a type stay in code.
- Audience measurement.
