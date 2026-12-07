import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseItemRef, parseVaultConfig } from "../src/provider.js";
import {
  COLLECTION,
  FAKE,
  FakeSealedError,
  ORG,
  OTHER_COLLECTION,
  VAULT_ID,
  loginItem,
  makeProvider,
  setupFakeBw,
  vault,
} from "./helpers.js";

const ITEM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NOTE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const FOREIGN = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const LATE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

type Fake = ReturnType<typeof setupFakeBw>;

function seed() {
  return [
    loginItem({ id: ITEM, name: "GITHUB_TOKEN", password: "ghp-value-1", fields: [{ name: "webhook", value: "hook-value" }] }),
    { id: NOTE, object: "item", organizationId: ORG, collectionIds: [COLLECTION], type: 2, name: "NOTE", notes: "note-value", fields: [] },
    loginItem({ id: FOREIGN, name: "PRIVATE", password: "not-shared", collectionIds: [OTHER_COLLECTION] }),
  ];
}

async function unlocked(fake: Fake, config: Record<string, unknown> = {}) {
  const { provider, credentials } = makeProvider(fake);
  const saved = await provider.runAction({
    action: "credentials",
    input: { clientId: FAKE.clientId, clientSecret: FAKE.clientSecret },
    providerConfig: vault(config),
    actor: { userId: "user-1" },
  });
  const runtime = vault({ ...config, ...saved.configPatch });
  await provider.runAction({ action: "unlock", input: { password: FAKE.masterPassword }, providerConfig: runtime, actor: { userId: "user-1" } });
  return { provider, credentials, runtime, saved };
}

describe("parseVaultConfig", () => {
  it("defaults to the US region and manual unlock", () => {
    expect(parseVaultConfig({ organizationId: ORG, collectionId: COLLECTION })).toMatchObject({
      region: "us",
      unlockMode: "manual",
      serverUrl: null,
      clientIdSecretId: null,
    });
  });

  it("rejects unknown keys so no credential can be stored in the config", () => {
    expect(() => parseVaultConfig({ organizationId: ORG, collectionId: COLLECTION, clientSecret: "x" })).toThrow(/Unknown/);
  });

  it("needs Bitwarden ids and an https URL for a custom server", () => {
    expect(() => parseVaultConfig({ organizationId: "org", collectionId: COLLECTION })).toThrow(/organizationId/);
    expect(() => parseVaultConfig({ organizationId: ORG, collectionId: COLLECTION, region: "custom", serverUrl: "http://x" })).toThrow(/https/);
  });
});

describe("parseItemRef", () => {
  it("reads <itemId> and <itemId>#<field>", () => {
    expect(parseItemRef(ITEM)).toEqual({ itemId: ITEM, field: null });
    expect(parseItemRef(`${ITEM}#webhook`)).toEqual({ itemId: ITEM, field: "webhook" });
    expect(parseItemRef("nope")).toBeNull();
  });
});

describe("bitwarden provider over a fake bw", () => {
  let fake: Fake;
  beforeEach(() => {
    fake = setupFakeBw(seed());
  });
  afterEach(() => fake.cleanup());

  it("is sealed until unlocked in manual mode", async () => {
    const { provider } = makeProvider(fake);
    await expect(provider.resolveVersion({ material: {}, externalRef: ITEM, providerConfig: vault() }))
      .rejects.toBeInstanceOf(FakeSealedError);
    await expect(provider.resolveVersion({ material: {}, externalRef: ITEM, providerConfig: vault() }))
      .rejects.toMatchObject({ code: "provider_sealed", providerConfigId: VAULT_ID });
  });

  it("stores credentials as secrets, logs in with the API key and unlocks without a TTY", async () => {
    const { saved, credentials } = await unlocked(fake);
    expect(Object.keys(saved.configPatch ?? {})).toEqual(["clientIdSecretId", "clientSecretSecretId"]);
    expect([...credentials.values()]).toEqual([FAKE.clientId, FAKE.clientSecret]);
    const state = fake.state();
    expect(state.serverUrl).toBe("https://vault.bitwarden.com");
    expect(state.loggedIn).toBe(true);
    const login = state.calls.find((call) => call.args[0] === "login");
    expect(login?.env).toEqual(expect.arrayContaining(["BW_CLIENTID", "BW_CLIENTSECRET", "BITWARDENCLI_APPDATA_DIR"]));
  });

  it("never passes a credential or a value on the command line", async () => {
    const { provider, runtime } = await unlocked(fake);
    await provider.createSecret({ value: "new-secret-value", context: { companyId: "c", secretKey: "K", secretName: "K", version: 1 }, providerConfig: runtime });
    const argv = JSON.stringify(fake.state().calls.map((call) => call.args));
    for (const value of [FAKE.clientId, FAKE.clientSecret, FAKE.masterPassword, "new-secret-value"]) {
      expect(argv).not.toContain(value);
    }
  });

  it("refuses a wrong master password and stays sealed", async () => {
    const { provider } = makeProvider(fake);
    const saved = await provider.runAction({
      action: "credentials",
      input: { clientId: FAKE.clientId, clientSecret: FAKE.clientSecret },
      providerConfig: vault(),
      actor: { userId: null },
    });
    const runtime = vault(saved.configPatch);
    await expect(provider.runAction({ action: "unlock", input: { password: "wrong" }, providerConfig: runtime, actor: { userId: null } }))
      .rejects.toMatchObject({ code: "access_denied" });
    expect((await provider.healthCheck({ providerConfig: runtime })).details).toMatchObject({ code: "vault_sealed" });
  });

  it("resolves the login password, a secure note and a custom field", async () => {
    const { provider, runtime } = await unlocked(fake);
    expect(await provider.resolveVersion({ material: {}, externalRef: ITEM, providerConfig: runtime })).toBe("ghp-value-1");
    expect(await provider.resolveVersion({ material: {}, externalRef: NOTE, providerConfig: runtime })).toBe("note-value");
    expect(await provider.resolveVersion({ material: {}, externalRef: `${ITEM}#webhook`, providerConfig: runtime })).toBe("hook-value");
  });

  it("always returns the current value (no Bitwarden versions)", async () => {
    const { provider, runtime } = await unlocked(fake);
    fake.patchState((state) => {
      state.items[0]!.login.password = "ghp-value-2";
    });
    expect(await provider.resolveVersion({ material: {}, externalRef: ITEM, providerConfig: runtime })).toBe("ghp-value-2");
  });

  it("syncs on a miss", async () => {
    const { provider, runtime } = await unlocked(fake);
    fake.patchState((state) => {
      state.items.push({ ...loginItem({ id: LATE, name: "LATE", password: "late-value" }), pendingSync: true });
    });
    const syncsBefore = fake.state().syncs;
    expect(await provider.resolveVersion({ material: {}, externalRef: LATE, providerConfig: runtime })).toBe("late-value");
    expect(fake.state().syncs).toBe(syncsBefore + 1);
  });

  it("does not read items outside the shared collection", async () => {
    const { provider, runtime } = await unlocked(fake);
    await expect(provider.resolveVersion({ material: {}, externalRef: FOREIGN, providerConfig: runtime }))
      .rejects.toMatchObject({ code: "not_found" });
  });

  it("creates managed secrets as login items in the shared collection", async () => {
    const { provider, runtime } = await unlocked(fake);
    const prepared = await provider.createSecret({
      value: "managed-value",
      context: { companyId: "c", secretKey: "API_KEY", secretName: "API_KEY", version: 1 },
      providerConfig: runtime,
    });
    const item = fake.state().items.find((candidate) => candidate.id === prepared.externalRef);
    expect(item).toMatchObject({ name: "API_KEY", type: 1, organizationId: ORG, collectionIds: [COLLECTION], login: { password: "managed-value" } });
    expect(prepared.material).toEqual({ itemId: prepared.externalRef, field: null });
    expect(prepared).not.toHaveProperty("value");
  });

  it("rotates by rewriting the item's password", async () => {
    const { provider, runtime } = await unlocked(fake);
    const prepared = await provider.createVersion({ value: "ghp-value-3", externalRef: ITEM, providerConfig: runtime });
    expect(prepared.externalRef).toBe(ITEM);
    expect(fake.state().items.find((item) => item.id === ITEM)?.login.password).toBe("ghp-value-3");
  });

  it("lists the shared collection, names and ids only, after a sync", async () => {
    const { provider, runtime } = await unlocked(fake);
    const syncsBefore = fake.state().syncs;
    const listed = await provider.listRemoteSecrets({ providerConfig: runtime });
    expect(fake.state().syncs).toBe(syncsBefore + 1);
    expect(listed.secrets.map((secret) => secret.name).sort()).toEqual(["GITHUB_TOKEN", "NOTE"]);
    expect(JSON.stringify(listed)).not.toContain("ghp-value-1");
    expect(JSON.stringify(listed)).not.toContain("note-value");
  });

  it("links an item without copying its value into the material", async () => {
    const { provider, runtime } = await unlocked(fake);
    const prepared = await provider.linkExternalSecret({ externalRef: `${ITEM}#webhook`, providerConfig: runtime });
    expect(prepared.material).toEqual({ itemId: ITEM, field: "webhook" });
    expect(JSON.stringify(prepared)).not.toContain("hook-value");
  });

  it("never deletes or trashes anything in Bitwarden", async () => {
    const { provider, runtime } = await unlocked(fake);
    await provider.deleteOrArchive();
    await provider.deleteOrArchive();
    expect(fake.state().deleted).toEqual([]);
    expect(fake.state().calls.some((call) => call.args[0] === "delete")).toBe(false);
    expect(fake.state().items).toHaveLength(3);
    void runtime;
  });

  it("seals again when locked, and reports the seal in its health", async () => {
    const { provider, runtime } = await unlocked(fake);
    expect((await provider.healthCheck({ providerConfig: runtime })).status).toBe("ok");
    await provider.runAction({ action: "lock", input: {}, providerConfig: runtime, actor: { userId: null } });
    const health = await provider.healthCheck({ providerConfig: runtime });
    expect(health).toMatchObject({ status: "warn", details: { code: "vault_sealed" } });
    await expect(provider.resolveVersion({ material: {}, externalRef: ITEM, providerConfig: runtime }))
      .rejects.toBeInstanceOf(FakeSealedError);
  });

  it("drops a session bw no longer accepts and reads as sealed", async () => {
    const { provider, runtime } = await unlocked(fake);
    fake.patchState((state) => {
      state.sessions = [];
    });
    await expect(provider.resolveVersion({ material: {}, externalRef: ITEM, providerConfig: runtime }))
      .rejects.toBeInstanceOf(FakeSealedError);
  });

  it("unlocks itself in automatic mode with the stored master password", async () => {
    const { provider } = makeProvider(fake);
    const saved = await provider.runAction({
      action: "credentials",
      input: { clientId: FAKE.clientId, clientSecret: FAKE.clientSecret, masterPassword: FAKE.masterPassword },
      providerConfig: vault({ unlockMode: "automatic" }),
      actor: { userId: null },
    });
    expect(saved.configPatch).toHaveProperty("masterPasswordSecretId");
    const runtime = vault({ unlockMode: "automatic", ...saved.configPatch });
    expect(await provider.resolveVersion({ material: {}, externalRef: ITEM, providerConfig: runtime })).toBe("ghp-value-1");
  });

  it("keeps action results free of credentials", async () => {
    const { provider } = makeProvider(fake);
    const saved = await provider.runAction({
      action: "credentials",
      input: { clientId: FAKE.clientId, clientSecret: FAKE.clientSecret, masterPassword: FAKE.masterPassword },
      providerConfig: vault(),
      actor: { userId: null },
    });
    const text = JSON.stringify(saved);
    for (const value of Object.values(FAKE)) expect(text).not.toContain(value);
  });

  it("describes a vault panel for the Secrets page", () => {
    const { provider } = makeProvider(fake);
    const descriptor = provider.descriptor();
    expect(descriptor.id).toBe("bitwarden_password_manager");
    expect(descriptor.vaultPanel.actions.map((action: { id: string }) => action.id)).toEqual(["credentials", "unlock", "lock"]);
  });
});
