import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBinaryResolver } from "../src/binary.js";
import { createBwClient } from "../src/cli.js";
import { createBitwardenProvider } from "../src/provider.js";

/** Fake credentials of the fake `bw`: never real ones (guardrail). */
export const FAKE = {
  clientId: "user.fake-client-id",
  clientSecret: "fake-client-secret-value",
  masterPassword: "fake-master-password",
};

export const ORG = "11111111-1111-4111-8111-111111111111";
export const COLLECTION = "22222222-2222-4222-8222-222222222222";
export const OTHER_COLLECTION = "33333333-3333-4333-8333-333333333333";
export const VAULT_ID = "44444444-4444-4444-8444-444444444444";
export const COMPANY_ID = "55555555-5555-4555-8555-555555555555";

export class FakeClientError extends Error {
  code: string;
  provider: string;
  operation: string;
  constructor(options: { code: string; provider: string; operation: string; message: string }) {
    super(options.message);
    this.code = options.code;
    this.provider = options.provider;
    this.operation = options.operation;
  }
}

export class FakeSealedError extends FakeClientError {
  providerConfigId: string | null;
  constructor(options: { provider: string; providerConfigId: string | null; operation: string; message?: string }) {
    super({ code: "provider_sealed", provider: options.provider, operation: options.operation, message: options.message ?? "sealed" });
    this.providerConfigId = options.providerConfigId;
  }
}

export interface FakeState {
  clientId: string;
  clientSecret: string;
  masterPassword: string;
  serverUrl: string | null;
  loggedIn: boolean;
  sessions: string[];
  syncs: number;
  items: Array<Record<string, any>>;
  deleted: string[];
  calls: Array<{ args: string[]; env: string[] }>;
}

/** A temp directory holding the fake `bw` (a script on a PATH) and the plugin data directory. */
export function setupFakeBw(items: Array<Record<string, any>> = []) {
  const root = mkdtempSync(path.join(tmpdir(), "microvac-bw-"));
  const bin = path.join(root, "bin");
  const data = path.join(root, "data");
  mkdirSync(bin, { recursive: true });
  mkdirSync(data, { recursive: true });
  copyFileSync(fileURLToPath(new URL("./fake-bw.mjs", import.meta.url)), path.join(bin, "fake-bw.mjs"));
  writeFileSync(path.join(bin, "bw"), `#!/bin/sh\nexec node "$(dirname "$0")/fake-bw.mjs" "$@"\n`);
  chmodSync(path.join(bin, "bw"), 0o755);
  const statePath = path.join(bin, "state.json");
  const initial: FakeState = {
    ...FAKE,
    serverUrl: null,
    loggedIn: false,
    sessions: [],
    syncs: 0,
    items,
    deleted: [],
    calls: [],
  };
  writeFileSync(statePath, JSON.stringify(initial));
  return {
    root,
    bin,
    data,
    state: (): FakeState => JSON.parse(readFileSync(statePath, "utf8")),
    patchState(patch: (state: FakeState) => void) {
      const state = JSON.parse(readFileSync(statePath, "utf8"));
      patch(state);
      writeFileSync(statePath, JSON.stringify(state));
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

export function loginItem(input: { id: string; name: string; password: string; collectionIds?: string[]; fields?: Array<{ name: string; value: string }> }) {
  return {
    id: input.id,
    object: "item",
    organizationId: ORG,
    collectionIds: input.collectionIds ?? [COLLECTION],
    type: 1,
    name: input.name,
    notes: null,
    fields: input.fields ?? [],
    login: { username: "svc", password: input.password, uris: [] },
  };
}

/** A provider over the fake `bw`, with an in-memory credential store. */
export function makeProvider(fake: ReturnType<typeof setupFakeBw>) {
  const credentials = new Map<string, string>();
  let next = 0;
  const host = {
    dataDir: (providerId: string) => path.join(fake.data, providerId),
    readCredential: async ({ secretId }: { companyId: string; secretId: string }) => {
      const value = credentials.get(secretId);
      if (value === undefined) throw new Error("no credential");
      return value;
    },
    writeCredential: async (input: { secretId?: string | null; value: string }) => {
      const id = input.secretId ?? `00000000-0000-4000-8000-${String(++next).padStart(12, "0")}`;
      credentials.set(id, input.value);
      return id;
    },
  };
  const binary = createBinaryResolver({ binDir: path.join(fake.data, "bin"), pathVariable: fake.bin, download: false });
  const provider = createBitwardenProvider({
    host,
    errors: { SecretProviderClientError: FakeClientError as never, SealedVaultError: FakeSealedError as never },
    bw: (appDataDir) => createBwClient({ binary, appDataDir }),
  });
  return { provider, credentials, host };
}

export function vault(config: Record<string, unknown> = {}) {
  return {
    id: VAULT_ID,
    companyId: COMPANY_ID,
    provider: "bitwarden_password_manager",
    status: "ready",
    config: { organizationId: ORG, collectionId: COLLECTION, ...config },
  };
}
