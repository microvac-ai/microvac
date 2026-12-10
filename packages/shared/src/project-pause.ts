import { z } from "zod";

/**
 * Microvac ADR 0030 — manual project pause and project snooze.
 *
 * Both actions write `pausedAt` and `pauseReason = "manual"` on the project,
 * who paused it and an optional note; Snooze also writes a `resumeAt`. The
 * project status is never touched. At `resumeAt` the resume behaviour applies:
 *
 * - `resume_notify` (A, default): the project resumes and an inbox entry says so;
 * - `ask` (B): a decision card « Resume project X? » waits for an answer, and
 *   approving it resumes the project;
 * - `resume_silent` (C): the project resumes without a notification.
 */
export const PROJECT_RESUME_BEHAVIOURS = ["resume_notify", "ask", "resume_silent"] as const;
export type ProjectResumeBehaviour = (typeof PROJECT_RESUME_BEHAVIOURS)[number];

export const DEFAULT_PROJECT_RESUME_BEHAVIOUR: ProjectResumeBehaviour = "resume_notify";

/** Who set a manual pause: a person (board user) or an agent. */
export const PROJECT_PAUSE_ACTOR_TYPES = ["user", "agent"] as const;
export type ProjectPauseActorType = (typeof PROJECT_PAUSE_ACTOR_TYPES)[number];

/** Payload `kind` of the approval card that asks to resume a project. */
export const PROJECT_RESUME_APPROVAL_KIND = "project_resume";
/** Payload `kind` of the inbox entry left when a snooze ends with `resume_notify`. */
export const PROJECT_RESUME_NOTICE_KIND = "project_resume_notice";

/** Error code of the 403 an agent gets when it tries to lift a pause a person set. */
export const PROJECT_PAUSED_BY_HUMAN_CODE = "project_paused_by_human";

/** Company settings of ADR 0030 (Settings › General). */
export interface ProjectPausePrefs {
  /** What happens when a snooze reaches its date; a snooze may override it. */
  resumeBehaviour: ProjectResumeBehaviour;
  /** Default of the « Reactivate the project » checkbox on task create/assign. */
  reactivateOnTaskDefault: boolean;
}

export function defaultProjectPausePrefs(): ProjectPausePrefs {
  return { resumeBehaviour: DEFAULT_PROJECT_RESUME_BEHAVIOUR, reactivateOnTaskDefault: false };
}

/** Validates a PATCH body and sanitizes a stored row; missing keys take the defaults. */
export const projectPausePrefsSchema = z
  .object({
    resumeBehaviour: z.enum(PROJECT_RESUME_BEHAVIOURS).optional().default(DEFAULT_PROJECT_RESUME_BEHAVIOUR),
    reactivateOnTaskDefault: z.boolean().optional().default(false),
  })
  .strict()
  .transform((value): ProjectPausePrefs => ({
    resumeBehaviour: value.resumeBehaviour,
    reactivateOnTaskDefault: value.reactivateOnTaskDefault,
  }));

const pauseNoteSchema = z.string().trim().max(2000).nullable().optional();

/** `POST /projects/:id/pause` — pause with no date. */
export const pauseProjectSchema = z
  .object({
    note: pauseNoteSchema,
    /** Also cancel the project's runs in progress; by default they finish. */
    stopActiveRuns: z.boolean().optional().default(false),
  })
  .strict();
export type PauseProject = z.infer<typeof pauseProjectSchema>;

/** `POST /projects/:id/snooze` — pause until `resumeAt`. */
export const snoozeProjectSchema = z
  .object({
    resumeAt: z.coerce.date().refine((value) => !Number.isNaN(value.getTime()), "Invalid resume date"),
    /** Overrides the company's resume behaviour for this snooze. */
    resumeBehaviour: z.enum(PROJECT_RESUME_BEHAVIOURS).nullable().optional(),
    note: pauseNoteSchema,
    stopActiveRuns: z.boolean().optional().default(false),
  })
  .strict();
export type SnoozeProject = z.infer<typeof snoozeProjectSchema>;

/**
 * `POST /projects/:id/reopen-request` — an agent asks the board to resume a
 * project a person paused; approving the card resumes it.
 */
export const projectReopenRequestSchema = z
  .object({
    reason: z.string().trim().min(1).max(2000),
  })
  .strict();
export type ProjectReopenRequest = z.infer<typeof projectReopenRequestSchema>;

/** `POST /projects/:id/resume`. */
export const resumeProjectSchema = z.object({}).strict();
export type ResumeProject = z.infer<typeof resumeProjectSchema>;
