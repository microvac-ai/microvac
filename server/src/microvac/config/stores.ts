import path from "node:path";
import type { Db } from "@paperclipai/db";
import { ConfigPolicyStore, CONFIG_POLICY_FILENAME } from "./policy.js";
import { ConfigGrants, CONFIG_GRANTS_FILENAME } from "./grants.js";
import { ConfirmationDesk, CONFIG_CONFIRMATIONS_FILENAME, type ConfirmationCard } from "./confirmations.js";

/**
 * The private stores next to the configuration journal: policy settings,
 * Configure Microvac grants and pending confirmations. The kernel mounts
 * them; the config routes attach the database the confirmation card needs.
 */

export interface ConfigStores {
  policy: ConfigPolicyStore;
  grants: ConfigGrants;
  confirmations: ConfirmationDesk;
}

let card: ConfirmationCard | null = null;
let settler: (() => Promise<void>) | null = null;
let attachedDb: Db | null = null;

/** Stores of one instance directory. */
export function createConfigStores(directory: string): ConfigStores {
  return {
    policy: new ConfigPolicyStore(path.join(directory, CONFIG_POLICY_FILENAME)),
    grants: new ConfigGrants(path.join(directory, CONFIG_GRANTS_FILENAME)),
    confirmations: new ConfirmationDesk(path.join(directory, CONFIG_CONFIRMATIONS_FILENAME), () => card),
  };
}

let active: ConfigStores | null = null;

export function activeConfigStores(): ConfigStores | null {
  return active;
}

export function mountConfigStores(stores: ConfigStores): () => void {
  active = stores;
  return () => {
    if (active === stores) active = null;
  };
}

/** Called by the config routes: the card that asks humans, and the function that applies their answers. */
export function attachConfirmationCard(db: Db, next: ConfirmationCard, settle: () => Promise<void>): void {
  attachedDb = db;
  card = next;
  settler = settle;
}

export function attachedConfigDatabase(): Db | null {
  return attachedDb;
}

/** Applies the answered confirmations, if the routes are attached. */
export async function settleConfirmations(): Promise<void> {
  if (!active || !settler) return;
  if (!(await active.confirmations.hasPending())) return;
  await settler();
}
