import type { Context } from "@deepseek-ai/cordis";
import type { Db } from "@paperclipai/db";
import { logger } from "../../middleware/logger.js";
import { secretRequestService, withSecretScopeEnv } from "./service.js";

declare module "../kernel/hooks.js" {
  interface HookPoints {
    /**
     * Run preparation (ADR 0019 / MON-1842): the agent's adapter config with
     * the env bindings of every secret scope that reaches it. Filled by the
     * `secret-requests` plugin; off or absent, `value` comes back unchanged.
     */
    "agent.run.secretScopeEnv": {
      value: Record<string, unknown>;
      context: { companyId: string; agentId: string; lowTrust: boolean };
    };
  }
}

type Desk = ReturnType<typeof secretRequestService>;

let activeDesk: Desk | null = null;
let attachedDb: Db | null = null;
let attachListeners: (() => void)[] = [];

/** The desk the secret-request routes call; `null` while the plugin is off. */
export function activeSecretRequestDesk(): Desk | null {
  return activeDesk;
}

/** Called by the secret-request routes with the server's database. */
export function attachSecretRequestDatabase(db: Db): void {
  attachedDb = db;
  for (const listener of attachListeners) listener();
}

/**
 * The `secretRequestPort` the plugin opens in its own context (MON-1842):
 * it serves the desk and fills the `agent.run.secretScopeEnv` hook only
 * while the plugin runs, so the card, its route and the scoped env bindings
 * disappear cleanly when it is off. Existing cards, scopes and bindings stay
 * in the database untouched, and come back once the plugin runs again.
 */
export class SecretRequestPortService {
  private stop: (() => void) | null = null;

  constructor(ctx: Context) {
    const connect = () => {
      if (attachedDb && !this.stop) {
        activeDesk = secretRequestService(attachedDb);
        this.stop = () => {
          activeDesk = null;
        };
      }
    };
    connect();
    attachListeners.push(connect);
    ctx.effect(
      () => () => {
        attachListeners = attachListeners.filter((listener) => listener !== connect);
        this.stop?.();
        this.stop = null;
      },
      "secret-requests/attach",
    );
  }

  /** Hook handler for `agent.run.secretScopeEnv`: never fails a run. */
  async applyScopeEnv(
    value: Record<string, unknown>,
    context: { companyId: string; agentId: string; lowTrust: boolean },
  ): Promise<Record<string, unknown>> {
    if (!attachedDb) return value;
    return withSecretScopeEnv(attachedDb, context, value, (error) =>
      logger.warn({ err: error }, "Scoped secrets could not be added; the run continues without them"));
  }
}

/** The `secretRequestPort` factory `microvacPorts` declares. */
export function secretRequestPort() {
  return (owner: Context) => new SecretRequestPortService(owner);
}
