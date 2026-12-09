import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { companies, summarySlots } from "@paperclipai/db";
import type { createDeliveryWorkCoordinator } from "./delivery-work-coordinator.js";
import { DELIVERY_QUEUES } from "./delivery-work-notifications.js";
import { summarySlotService } from "./summary-slots.js";
import { summarySlotSessionTaskKey } from "../routes/summary-slots.js";
import { queueIssueAssignmentWakeup } from "./issue-assignment-wakeup.js";
import { heartbeatService } from "./heartbeat.js";
import { instanceSettingsService } from "./instance-settings.js";
import { logger } from "../middleware/logger.js";

/**
 * MON-1346 — periodic generation of the Dashboard's company-wide "activity
 * since last period" summary card.
 *
 * Reuses `summary_slots` (scopeKind "dashboard_activity", slotKey "header",
 * scopeId always null — company-scoped) and the Summarizer built-in agent,
 * exactly like the existing manual-generate endpoint
 * (`POST /summary-slots/:scopeKind/:slotKey/generate`), but triggered on an
 * autonomous server cadence instead of a board/user action (grill round 1,
 * resolved answer: "Cadence serveur autonome, comme les routines
 * existantes"). The reported window is a rolling `periodHours` lookback from
 * now, never "since this viewer's last visit" (resolved answer:
 * "Fenêtre glissante = la période réglée").
 */

type Coordinator = Pick<ReturnType<typeof createDeliveryWorkCoordinator>, "register">;

const SCOPE_KIND = "dashboard_activity";
const SLOT_KEY = "header";
/** How often to check for a due company. Generation itself only happens once
 * a company's own `periodHours` has elapsed since its last run. */
const POLL_RETRY_MS = 60_000;

interface DueCompanyRow {
  companyId: string;
  periodHours: number;
  dueAt: number;
}

export async function loadEnabledCompanies(db: Db): Promise<DueCompanyRow[]> {
  const rows = await db
    .select({
      companyId: companies.id,
      status: companies.status,
      prefs: companies.dashboardActivitySummaryPrefs,
      lastGeneratedAt: summarySlots.lastGeneratedAt,
      slotStatus: summarySlots.status,
    })
    .from(companies)
    .leftJoin(
      summarySlots,
      and(
        eq(summarySlots.companyId, companies.id),
        eq(summarySlots.scopeKind, SCOPE_KIND),
        eq(summarySlots.slotKey, SLOT_KEY),
        isNull(summarySlots.scopeId),
      ),
    );

  const now = Date.now();
  const due: DueCompanyRow[] = [];
  for (const row of rows) {
    if (row.status !== "active") continue;
    if (!row.prefs?.enabled) continue;
    // A generation already in flight is left alone; `generate()` would just
    // dedupe it anyway, but skipping here avoids a wasted selector round-trip.
    if (row.slotStatus === "generating") continue;
    const periodHours = row.prefs.periodHours;
    const periodMs = periodHours * 60 * 60 * 1000;
    const dueAt = row.lastGeneratedAt ? row.lastGeneratedAt.getTime() + periodMs : now;
    due.push({ companyId: row.companyId, periodHours, dueAt });
  }
  return due;
}

export function registerDashboardActivitySummaryWork(db: Db, coordinator: Coordinator) {
  // Lazy: constructed on first actual use, not at server-boot registration
  // time. summarySlotService() pulls in builtInAgentService -> routineService
  // -> heartbeatService, a heavy chain most tests never exercise; building it
  // eagerly here made every server start (including unrelated test suites)
  // depend on that full chain being mockable.
  const settings = instanceSettingsService(db);
  let nextDeadline: number | null = null;

  async function generateFor(company: DueCompanyRow): Promise<void> {
    const svc = summarySlotService(db);
    const heartbeat = heartbeatService(db);
    const windowSince = new Date(Date.now() - company.periodHours * 60 * 60 * 1000);
    const result = await svc.generate(
      { companyId: company.companyId, scopeKind: SCOPE_KIND, slotKey: SLOT_KEY, scopeId: null },
      { agentId: null, userId: null, runId: null },
      { windowSince },
    );
    if (result.alreadyGenerating) return;
    await queueIssueAssignmentWakeup({
      heartbeat,
      issue: {
        id: result.generatingIssue.id,
        assigneeAgentId: result.generatingIssue.assigneeAgentId ?? null,
        status: result.generatingIssue.status,
      },
      reason: "dashboard_activity_summary_generation_due",
      mutation: "summary_slot.generate",
      contextSource: "dashboard-activity-summary-worker",
      requestedByActorType: "system",
      requestedByActorId: null,
      requestedByActorCompanyId: company.companyId,
      taskKey: summarySlotSessionTaskKey({
        companyId: company.companyId,
        scopeKind: SCOPE_KIND,
        slotKey: SLOT_KEY,
        scopeId: null,
      }),
    });
  }

  return coordinator.register(DELIVERY_QUEUES.dashboardActivitySummary, {
    retryMs: POLL_RETRY_MS,
    async run(signal) {
      const experimental = await settings.getExperimental();
      if (experimental.enableSummaries !== true) return;
      const due = (await loadEnabledCompanies(db)).filter((company) => company.dueAt <= Date.now());
      for (const company of due) {
        if (signal.aborted) return;
        try {
          await generateFor(company);
        } catch (error) {
          logger.warn(
            { err: error, companyId: company.companyId },
            "Dashboard activity summary generation failed",
          );
        }
      }
    },
    async hasPending() {
      const experimental = await settings.getExperimental();
      if (experimental.enableSummaries !== true) {
        nextDeadline = null;
        return false;
      }
      const due = await loadEnabledCompanies(db);
      if (due.length === 0) {
        nextDeadline = null;
        return false;
      }
      nextDeadline = Math.min(...due.map((company) => company.dueAt));
      return nextDeadline <= Date.now();
    },
    nextRunAt: () => nextDeadline,
  });
}
