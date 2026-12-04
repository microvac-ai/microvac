import type { Db } from "@paperclipai/db";
import { logger } from "../../middleware/logger.js";
import { secretRequestService } from "./service.js";

const SWEEP_MS = 60 * 60 * 1000;

/** Hourly: pending secret requests expire after 14 days, like secret proposals (ADR 0019). */
export function startSecretRequestExpiry(db: Db) {
  const svc = secretRequestService(db);
  const sweep = () => {
    void svc.expireDue().catch((err) => logger.warn({ err }, "Secret request expiry sweep failed"));
  };
  const timer = setInterval(sweep, SWEEP_MS);
  timer.unref?.();
  sweep();
  return { stop: () => clearInterval(timer) };
}
