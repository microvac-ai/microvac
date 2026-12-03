// Microvac core updates (ADR 0012): builds the instance's update service from
// the server's configuration and publishes it to the admin routes.

import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { heartbeatRuns, instanceUserRoles, type Db } from "@paperclipai/db";
import { resolvePaperclipHomeDir, resolvePaperclipInstanceId } from "../../home-paths.js";
import { serverVersion } from "../../version.js";
import { resolveMicrovacConfigPath } from "../kernel/config-path.js";
import { activePushNotifier } from "../push/notifier.js";
import { createUpdateProcessLauncher } from "./process.js";
import { createUpdateRegistry } from "./registry.js";
import { MicrovacCoreUpdates, setActiveCoreUpdates, type UpdateNotice } from "./service.js";

export const CORE_UPDATES_STATE_FILENAME = "microvac-updates.json";
/** Logs and exit codes of the update processes, next to the state file. */
export const CORE_UPDATES_RUN_DIRNAME = "microvac-updates";

/** The local board user of a `local_trusted` instance, which is its admin. */
const LOCAL_BOARD_USER_ID = "local-board";

export function startMicrovacCoreUpdates(input: { db: Db; backupDir: string; localTrusted: boolean }): MicrovacCoreUpdates {
  const instanceDir = path.dirname(resolveMicrovacConfigPath());
  const updates = new MicrovacCoreUpdates({
    stateFile: path.join(instanceDir, CORE_UPDATES_STATE_FILENAME),
    paperclipHome: resolvePaperclipHomeDir(),
    instanceId: resolvePaperclipInstanceId(),
    backupDir: input.backupDir,
    currentVersion: serverVersion,
    registry: createUpdateRegistry(),
    launcher: createUpdateProcessLauncher({ runDir: path.join(instanceDir, CORE_UPDATES_RUN_DIRNAME) }),
    countActiveRuns: async () => {
      const [row] = await input.db
        .select({ count: sql<number>`count(*)::int` })
        .from(heartbeatRuns)
        .where(eq(heartbeatRuns.status, "running"));
      return Number(row?.count ?? 0);
    },
    notifyAdmins: (notice) => notifyAdmins(input.db, input.localTrusted, notice),
  });
  setActiveCoreUpdates(updates);
  updates.start();
  return updates;
}

/** Push to the instance admins' devices, when the push plugin runs. */
async function notifyAdmins(db: Db, localTrusted: boolean, notice: UpdateNotice): Promise<void> {
  const notifier = activePushNotifier();
  if (!notifier) return;
  const admins = await db
    .select({ userId: instanceUserRoles.userId })
    .from(instanceUserRoles)
    .where(eq(instanceUserRoles.role, "instance_admin"));
  const userIds = new Set(admins.map((row) => row.userId));
  if (localTrusted) userIds.add(LOCAL_BOARD_USER_ID);
  const subscriptions = await notifier.store.subscriptionsOf(userIds);
  if (subscriptions.length === 0) return;
  await notifier.deliver(subscriptions, {
    title: "Microvac update available",
    body: `Version ${notice.version} is ready to install.`,
    url: "/instance/settings/general",
    tag: `microvac-core-update-${notice.version}`,
  });
}
