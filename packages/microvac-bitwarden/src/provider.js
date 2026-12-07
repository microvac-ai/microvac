// @ts-check
/**
 * The `bitwarden_password_manager` secret provider (ADR 0023): Bitwarden
 * Password Manager through the `bw` CLI. Items live in one shared collection
 * of an organisation; Microvac never deletes or trashes them.
 *
 * Item mapping: item name = secret name; value = the login password, or the
 * note of a secure note; `<itemId>#<field>` names a custom field.
 */
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { BwCommandError } from "./cli.js";

export const PROVIDER_ID = "bitwarden_password_manager";

/** Sync every 5 minutes while unlocked (spec: "Sync"). */
export const SYNC_INTERVAL_MS = 5 * 60 * 1000;

const SERVERS = {
  us: "https://vault.bitwarden.com",
  eu: "https://vault.bitwarden.eu",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ITEM_REF_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:#(.{1,200}))?$/i;
const CONFIG_KEYS = new Set([
  "region",
  "serverUrl",
  "organizationId",
  "collectionId",
  "unlockMode",
  "clientIdSecretId",
  "clientSecretSecretId",
  "masterPasswordSecretId",
]);

const ITEM_TYPE_LOGIN = 1;
const ITEM_TYPE_SECURE_NOTE = 2;

/**
 * @typedef {{
 *   region: "us" | "eu" | "custom",
 *   serverUrl: string | null,
 *   organizationId: string,
 *   collectionId: string,
 *   unlockMode: "manual" | "automatic",
 *   clientIdSecretId: string | null,
 *   clientSecretSecretId: string | null,
 *   masterPasswordSecretId: string | null,
 * }} BitwardenVaultConfig
 *
 * @typedef {{ id: string, companyId?: string, provider: string, status: string, config: Record<string, unknown> }} VaultRuntime
 *
 * @typedef {{
 *   dataDir(providerId: string): string,
 *   readCredential(input: { companyId: string, secretId: string }): Promise<string>,
 *   writeCredential(input: { companyId: string, secretId?: string | null, name: string, description?: string | null, value: string, actorUserId: string | null }): Promise<string>,
 * }} PluginHost
 *
 * @typedef {new (options: { code: string, provider: string, operation: string, message: string }) => Error} ClientErrorClass
 * @typedef {new (options: { provider: string, providerConfigId: string | null, operation: string, message?: string }) => Error} SealedErrorClass
 *
 * @typedef {{
 *   host: PluginHost,
 *   errors: { SecretProviderClientError: ClientErrorClass, SealedVaultError: SealedErrorClass },
 *   bw: (appDataDir: string) => import("./cli.js").BwClient,
 *   now?: () => number,
 * }} ProviderDeps
 */

/** @param {unknown} value */
function sha256(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

/** @param {unknown} value */
function optionalId(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !UUID_RE.test(value)) throw new Error("Credential references must be secret ids");
  return value;
}

/**
 * Normalises a vault config. Rejects unknown keys so no credential can end up
 * in it: credentials are secrets referenced by id.
 * @param {Record<string, unknown>} raw
 * @returns {BitwardenVaultConfig}
 */
export function parseVaultConfig(raw) {
  for (const key of Object.keys(raw)) {
    if (!CONFIG_KEYS.has(key)) throw new Error(`Unknown Bitwarden vault setting: ${key}`);
  }
  const region = raw.region === undefined || raw.region === "" ? "us" : raw.region;
  if (region !== "us" && region !== "eu" && region !== "custom") throw new Error("Region must be us, eu or custom");
  let serverUrl = null;
  if (region === "custom") {
    if (typeof raw.serverUrl !== "string" || !/^https:\/\/[^\s/]+/i.test(raw.serverUrl)) {
      throw new Error("A custom region needs an https server URL");
    }
    serverUrl = raw.serverUrl.replace(/\/+$/, "");
  }
  for (const key of ["organizationId", "collectionId"]) {
    const value = raw[key];
    if (typeof value !== "string" || !UUID_RE.test(value.trim())) throw new Error(`${key} must be a Bitwarden id (UUID)`);
  }
  const unlockMode = raw.unlockMode === undefined || raw.unlockMode === "" ? "manual" : raw.unlockMode;
  if (unlockMode !== "manual" && unlockMode !== "automatic") throw new Error("Unlock mode must be manual or automatic");
  return {
    region,
    serverUrl,
    organizationId: String(raw.organizationId).trim().toLowerCase(),
    collectionId: String(raw.collectionId).trim().toLowerCase(),
    unlockMode,
    clientIdSecretId: optionalId(raw.clientIdSecretId),
    clientSecretSecretId: optionalId(raw.clientSecretSecretId),
    masterPasswordSecretId: optionalId(raw.masterPasswordSecretId),
  };
}

/** @param {BitwardenVaultConfig} config */
function serverUrlOf(config) {
  return config.region === "custom" ? /** @type {string} */ (config.serverUrl) : SERVERS[config.region];
}

/** @param {string} ref */
export function parseItemRef(ref) {
  const match = ITEM_REF_RE.exec(ref.trim());
  if (!match) return null;
  return { itemId: match[1].toLowerCase(), field: match[2] ?? null };
}

/**
 * The value an item ref points at.
 * @param {any} item
 * @param {string | null} field
 */
export function itemValue(item, field) {
  if (field) {
    const entry = Array.isArray(item.fields) ? item.fields.find((/** @type {any} */ candidate) => candidate?.name === field) : null;
    return typeof entry?.value === "string" ? entry.value : null;
  }
  if (item.type === ITEM_TYPE_LOGIN) return typeof item.login?.password === "string" ? item.login.password : null;
  if (item.type === ITEM_TYPE_SECURE_NOTE) return typeof item.notes === "string" ? item.notes : null;
  return null;
}

/** The descriptor and vault panel the Secrets page draws. */
export const descriptor = {
  id: PROVIDER_ID,
  label: "Bitwarden Password Manager",
  requiresExternalRef: false,
  supportsManagedValues: true,
  supportsExternalReferences: true,
  supportsExternalValueWrites: true,
  configured: true,
  vaultPanel: {
    guide: [
      "Create a dedicated Bitwarden account for Microvac (bitwarden.com, US region) and enable its personal API key.",
      "Create a free organisation, invite the Microvac account, create the collection \"Microvac\", and give the Microvac account access to that collection only.",
      "Create this vault with the organisation and collection ids, then save the API key under Credentials and unlock it.",
    ],
    configFields: [
      {
        key: "region",
        label: "Region",
        type: "select",
        defaultValue: "us",
        options: [
          { value: "us", label: "bitwarden.com (US)" },
          { value: "eu", label: "bitwarden.eu (EU)" },
          { value: "custom", label: "Self-hosted server (not tested)" },
        ],
      },
      { key: "serverUrl", label: "Server URL", type: "text", help: "Only for a self-hosted server." },
      { key: "organizationId", label: "Organisation id", type: "text", required: true },
      { key: "collectionId", label: "Collection id", type: "text", required: true, help: "The shared collection Microvac reads and writes." },
      {
        key: "unlockMode",
        label: "Unlock mode",
        type: "select",
        defaultValue: "manual",
        options: [
          { value: "manual", label: "Manual: a human unlocks after each restart" },
          { value: "automatic", label: "Automatic: the master password is stored encrypted" },
        ],
      },
    ],
    actions: [
      {
        id: "credentials",
        label: "Credentials",
        description: "API key of the Microvac Bitwarden account. Stored encrypted as company secrets; never shown again.",
        fields: [
          { key: "clientId", label: "Client id", type: "password", required: true },
          { key: "clientSecret", label: "Client secret", type: "password", required: true },
          { key: "masterPassword", label: "Master password", type: "password", help: "Automatic unlock mode only." },
        ],
      },
      {
        id: "unlock",
        label: "Unlock",
        description: "The master password stays in server memory only. Runs that waited on the vault resume.",
        whenHealthCode: "vault_sealed",
        fields: [{ key: "password", label: "Master password", type: "password", required: true }],
      },
      { id: "lock", label: "Lock", description: "Seals the vault until a human unlocks it.", fields: [] },
    ],
  },
};

/**
 * @param {ProviderDeps} deps
 */
export function createBitwardenProvider(deps) {
  const now = deps.now ?? Date.now;
  const { SecretProviderClientError, SealedVaultError } = deps.errors;
  /** @type {Map<string, { session: string, lastSync: number }>} */
  const sessions = new Map();

  /**
   * @param {string} code
   * @param {string} operation
   * @param {string} message
   */
  const clientError = (code, operation, message) =>
    new SecretProviderClientError({ code, provider: PROVIDER_ID, operation, message });

  /** @param {VaultRuntime | null | undefined} vault @param {string} operation */
  function requireVault(vault, operation) {
    if (!vault) throw clientError("invalid_request", operation, "Bitwarden secrets need a Bitwarden provider vault");
    let config;
    try {
      config = parseVaultConfig(vault.config ?? {});
    } catch (error) {
      throw clientError("invalid_request", operation, error instanceof Error ? error.message : "Invalid Bitwarden vault config");
    }
    return { vault, config };
  }

  /** @param {string} vaultId */
  function appDataDir(vaultId) {
    if (!UUID_RE.test(vaultId)) throw new Error("Invalid vault id");
    const dir = path.join(deps.host.dataDir(PROVIDER_ID), "vaults", vaultId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  /**
   * Maps a `bw` failure to a provider error; never forwards a value.
   * @param {unknown} error
   * @param {string} operation
   */
  function mapBwError(error, operation) {
    if (!(error instanceof BwCommandError)) return error;
    const text = error.message;
    if (/not found/i.test(text)) return clientError("not_found", operation, "Bitwarden item not found in the shared collection");
    if (/invalid master password|client_id or client_secret is incorrect|invalid_client|not authorized/i.test(text)) {
      return clientError("access_denied", operation, `Bitwarden refused the credentials: ${text}`);
    }
    if (/econnrefused|enotfound|etimedout|network|fetch failed/i.test(text)) {
      return clientError("provider_unavailable", operation, `Bitwarden is unreachable: ${text}`);
    }
    return clientError("provider_error", operation, `bw failed: ${text}`);
  }

  /**
   * Logs in with the API key (when needed) and unlocks with `password`.
   * @param {VaultRuntime} vault
   * @param {BitwardenVaultConfig} config
   * @param {string} password
   */
  async function unlockWith(vault, config, password) {
    const operation = "unlock";
    if (!vault.companyId) throw clientError("invalid_request", operation, "Save the vault before unlocking it");
    if (!config.clientIdSecretId || !config.clientSecretSecretId) {
      throw clientError("invalid_request", operation, "Save the Bitwarden API key under Credentials first");
    }
    const bw = deps.bw(appDataDir(vault.id));
    try {
      const status = await bw.json(["status"]);
      if (status?.status === "unauthenticated") {
        await bw.run(["config", "server", serverUrlOf(config)]);
        const [clientId, clientSecret] = await Promise.all([
          deps.host.readCredential({ companyId: vault.companyId, secretId: config.clientIdSecretId }),
          deps.host.readCredential({ companyId: vault.companyId, secretId: config.clientSecretSecretId }),
        ]);
        await bw.run(["login", "--apikey"], { env: { BW_CLIENTID: clientId, BW_CLIENTSECRET: clientSecret } });
      }
      const session = (await bw.run(["unlock", "--passwordenv", "BW_PASSWORD", "--raw"], { env: { BW_PASSWORD: password } })).trim();
      if (!session) throw clientError("provider_error", operation, "bw unlock returned no session");
      await bw.run(["sync"], { session });
      sessions.set(vault.id, { session, lastSync: now() });
      return session;
    } catch (error) {
      throw mapBwError(error, operation);
    }
  }

  /**
   * The session of an unlocked vault. A sealed vault unlocks itself in
   * automatic mode, and otherwise throws a sealed-vault error.
   * @param {VaultRuntime} vault
   * @param {BitwardenVaultConfig} config
   * @param {string} operation
   */
  async function session(vault, config, operation) {
    const open = sessions.get(vault.id);
    if (open) return open.session;
    if (config.unlockMode === "automatic" && config.masterPasswordSecretId && vault.companyId) {
      const password = await deps.host.readCredential({ companyId: vault.companyId, secretId: config.masterPasswordSecretId });
      return unlockWith(vault, config, password);
    }
    throw new SealedVaultError({ provider: PROVIDER_ID, providerConfigId: vault.id, operation });
  }

  /**
   * Runs `task` with an unlocked `bw`. When `bw` reports the vault locked or
   * logged out, the session is dropped and the vault reads as sealed.
   * @template T
   * @param {VaultRuntime | null | undefined} runtime
   * @param {string} operation
   * @param {(bw: import("./cli.js").BwClient, session: string, config: BitwardenVaultConfig) => Promise<T>} task
   * @returns {Promise<T>}
   */
  async function withVault(runtime, operation, task) {
    const { vault, config } = requireVault(runtime, operation);
    const key = await session(vault, config, operation);
    const bw = deps.bw(appDataDir(vault.id));
    try {
      return await task(bw, key, config);
    } catch (error) {
      if (error instanceof BwCommandError && /vault is locked|not logged in|session key is invalid/i.test(error.message)) {
        sessions.delete(vault.id);
        throw new SealedVaultError({ provider: PROVIDER_ID, providerConfigId: vault.id, operation });
      }
      throw mapBwError(error, operation);
    }
  }

  /**
   * @param {import("./cli.js").BwClient} bw
   * @param {string} key
   * @param {string} vaultId
   */
  async function sync(bw, key, vaultId) {
    await bw.run(["sync"], { session: key });
    const open = sessions.get(vaultId);
    if (open) open.lastSync = now();
  }

  /**
   * An item of the shared collection; syncs once on a miss.
   * @param {import("./cli.js").BwClient} bw
   * @param {string} key
   * @param {BitwardenVaultConfig} config
   * @param {string} vaultId
   * @param {string} itemId
   */
  async function getItem(bw, key, config, vaultId, itemId) {
    const read = async () => {
      try {
        return await bw.json(["get", "item", itemId], { session: key });
      } catch (error) {
        if (error instanceof BwCommandError && /not found/i.test(error.message)) return null;
        throw error;
      }
    };
    let item = await read();
    if (!item) {
      await sync(bw, key, vaultId);
      item = await read();
    }
    const inCollection = item
      && String(item.organizationId ?? "").toLowerCase() === config.organizationId
      && Array.isArray(item.collectionIds)
      && item.collectionIds.some((/** @type {unknown} */ id) => String(id).toLowerCase() === config.collectionId);
    if (!inCollection) throw clientError("not_found", "get_item", "Bitwarden item not found in the shared collection");
    return item;
  }

  /**
   * @param {string} itemId
   * @param {string | null} field
   * @param {string} value
   */
  function prepared(itemId, field, value) {
    const externalRef = field ? `${itemId}#${field}` : itemId;
    const valueSha256 = sha256(value);
    return {
      material: { itemId, field },
      valueSha256,
      fingerprintSha256: valueSha256,
      externalRef,
      providerVersionRef: null,
    };
  }

  /** @param {any} item @param {string | null} field @param {string} value */
  function withValue(item, field, value) {
    const next = structuredClone(item);
    if (field) {
      const fields = Array.isArray(next.fields) ? next.fields : [];
      const entry = fields.find((/** @type {any} */ candidate) => candidate?.name === field);
      if (entry) entry.value = value;
      else fields.push({ name: field, value, type: 1, linkedId: null });
      next.fields = fields;
    } else if (next.type === ITEM_TYPE_SECURE_NOTE) {
      next.notes = value;
    } else if (next.type === ITEM_TYPE_LOGIN) {
      next.login = { ...(next.login ?? {}), password: value };
    } else {
      throw clientError("invalid_request", "write_item", "Only login and secure-note items hold a Microvac value");
    }
    return next;
  }

  /** @param {any} item */
  function encode(item) {
    return Buffer.from(JSON.stringify(item), "utf8").toString("base64");
  }

  /**
   * @param {{ value: string, externalRef?: string | null, providerConfig?: VaultRuntime | null }} input
   * @param {string} operation
   */
  async function writeValue(input, operation) {
    const ref = input.externalRef ? parseItemRef(input.externalRef) : null;
    if (!ref) throw clientError("invalid_request", operation, "A Bitwarden secret ref is <itemId> or <itemId>#<field>");
    return withVault(input.providerConfig, operation, async (bw, key, config) => {
      const item = await getItem(bw, key, config, /** @type {VaultRuntime} */ (input.providerConfig).id, ref.itemId);
      await bw.run(["edit", "item", ref.itemId], { session: key, stdin: encode(withValue(item, ref.field, input.value)) });
      return prepared(ref.itemId, ref.field, input.value);
    });
  }

  /** @type {Record<string, (input: any) => Promise<any>>} */
  const actions = {
    async credentials({ input, providerConfig, actor }) {
      const { vault, config } = requireVault(providerConfig, "credentials");
      if (!vault.companyId) throw clientError("invalid_request", "credentials", "Save the vault before its credentials");
      const companyId = vault.companyId;
      const clientId = typeof input.clientId === "string" ? input.clientId.trim() : "";
      const clientSecret = typeof input.clientSecret === "string" ? input.clientSecret.trim() : "";
      if (!clientId || !clientSecret) throw clientError("invalid_request", "credentials", "Client id and client secret are required");
      const masterPassword = typeof input.masterPassword === "string" && input.masterPassword ? input.masterPassword : null;
      const short = vault.id.slice(0, 8);
      /** @param {string | null} secretId @param {string} label @param {string} value */
      const write = (secretId, label, value) => deps.host.writeCredential({
        companyId,
        secretId,
        name: `Bitwarden ${label} (${short})`,
        description: `Credential of the Bitwarden vault ${vault.id}. Managed by the Bitwarden plugin.`,
        value,
        actorUserId: actor.userId,
      });
      const configPatch = {
        clientIdSecretId: await write(config.clientIdSecretId, "client id", clientId),
        clientSecretSecretId: await write(config.clientSecretSecretId, "client secret", clientSecret),
        ...(masterPassword
          ? { masterPasswordSecretId: await write(config.masterPasswordSecretId, "master password", masterPassword) }
          : {}),
      };
      // New credentials take effect at the next unlock.
      sessions.delete(vault.id);
      await deps.bw(appDataDir(vault.id)).run(["logout"]).catch(() => undefined);
      return { result: { saved: Object.keys(configPatch), status: "sealed" }, configPatch };
    },
    async unlock({ input, providerConfig }) {
      const { vault, config } = requireVault(providerConfig, "unlock");
      const password = typeof input.password === "string" ? input.password : "";
      if (!password) throw clientError("invalid_request", "unlock", "The master password is required");
      await unlockWith(vault, config, password);
      return { result: { status: "unlocked" }, unlocked: true };
    },
    async lock({ providerConfig }) {
      const { vault } = requireVault(providerConfig, "lock");
      sessions.delete(vault.id);
      await deps.bw(appDataDir(vault.id)).run(["lock"]).catch(() => undefined);
      return { result: { status: "sealed" } };
    },
  };

  return {
    id: PROVIDER_ID,
    descriptor: () => structuredClone(descriptor),
    parseVaultConfig,

    /** @param {{ providerConfig?: VaultRuntime | null }} [input] */
    async validateConfig(input) {
      if (!input?.providerConfig) return { ok: true, warnings: [] };
      try {
        parseVaultConfig(input.providerConfig.config ?? {});
        return { ok: true, warnings: [] };
      } catch (error) {
        return { ok: false, warnings: [error instanceof Error ? error.message : "Invalid Bitwarden vault config"] };
      }
    },

    /** @param {{ value: string, context?: { secretName: string, [key: string]: unknown }, providerConfig?: VaultRuntime | null }} input */
    async createSecret(input) {
      return withVault(input.providerConfig, "create_secret", async (bw, key, config) => {
        const item = {
          organizationId: config.organizationId,
          collectionIds: [config.collectionId],
          folderId: null,
          type: ITEM_TYPE_LOGIN,
          name: input.context?.secretName ?? "Microvac secret",
          notes: "Managed by Microvac.",
          favorite: false,
          fields: [],
          login: { uris: [], username: null, password: input.value, totp: null },
          reprompt: 0,
        };
        const created = await bw.json(["create", "item"], { session: key, stdin: encode(item) });
        if (typeof created?.id !== "string") throw clientError("provider_error", "create_secret", "bw create returned no item id");
        return prepared(created.id.toLowerCase(), null, input.value);
      });
    },

    /** @param {{ value: string, externalRef?: string | null, providerConfig?: VaultRuntime | null }} input */
    async createVersion(input) {
      return writeValue(input, "create_version");
    },

    /** @param {{ externalRef: string, value: string, providerConfig?: VaultRuntime | null }} input */
    async updateExternalSecretValue(input) {
      return writeValue(input, "update_external_value");
    },

    /** @param {{ externalRef: string, providerConfig?: VaultRuntime | null }} input */
    async linkExternalSecret(input) {
      const ref = parseItemRef(input.externalRef);
      if (!ref) throw clientError("invalid_request", "link_secret", "A Bitwarden secret ref is <itemId> or <itemId>#<field>");
      return withVault(input.providerConfig, "link_secret", async (bw, key, config) => {
        const item = await getItem(bw, key, config, /** @type {VaultRuntime} */ (input.providerConfig).id, ref.itemId);
        const value = itemValue(item, ref.field);
        if (value === null) throw clientError("not_found", "link_secret", "The Bitwarden item has no value at that ref");
        return prepared(ref.itemId, ref.field, value);
      });
    },

    /** @param {{ providerConfig?: VaultRuntime | null, query?: string | null, nextToken?: string | null, pageSize?: number }} input */
    async listRemoteSecrets(input) {
      return withVault(input.providerConfig, "list_secrets", async (bw, key, config) => {
        await sync(bw, key, /** @type {VaultRuntime} */ (input.providerConfig).id);
        const args = ["list", "items", "--organizationid", config.organizationId, "--collectionid", config.collectionId];
        if (input.query) args.push("--search", input.query);
        const items = await bw.json(args, { session: key });
        const inCollection = (Array.isArray(items) ? items : []).filter((/** @type {any} */ item) =>
          Array.isArray(item?.collectionIds)
          && item.collectionIds.some((/** @type {unknown} */ id) => String(id).toLowerCase() === config.collectionId));
        const offset = Math.max(0, Number.parseInt(input.nextToken ?? "0", 10) || 0);
        const pageSize = Math.min(Math.max(input.pageSize ?? 50, 1), 100);
        const page = inCollection.slice(offset, offset + pageSize);
        return {
          // Names and ids only: the value is never copied (spec: "Link / import").
          secrets: page.map((/** @type {any} */ item) => ({
            externalRef: String(item.id).toLowerCase(),
            name: String(item.name ?? item.id),
            providerVersionRef: null,
            metadata: { itemType: item.type === ITEM_TYPE_SECURE_NOTE ? "secure_note" : item.type === ITEM_TYPE_LOGIN ? "login" : "other" },
          })),
          nextToken: offset + pageSize < inCollection.length ? String(offset + pageSize) : null,
        };
      });
    },

    /** @param {{ material: Record<string, unknown>, externalRef: string | null, providerConfig?: VaultRuntime | null }} input */
    async resolveVersion(input) {
      const ref = input.externalRef ? parseItemRef(input.externalRef)
        : typeof input.material?.itemId === "string" ? { itemId: input.material.itemId, field: typeof input.material.field === "string" ? input.material.field : null }
          : null;
      if (!ref) throw clientError("invalid_request", "resolve_secret", "The secret has no Bitwarden item ref");
      return withVault(input.providerConfig, "resolve_secret", async (bw, key, config) => {
        // No Bitwarden versions: always the current value (spec: "Versions").
        const item = await getItem(bw, key, config, /** @type {VaultRuntime} */ (input.providerConfig).id, ref.itemId);
        const value = itemValue(item, ref.field);
        if (value === null) throw clientError("not_found", "resolve_secret", "The Bitwarden item has no value at that ref");
        return value;
      });
    },

    /** Never deletes or trashes anything in Bitwarden: Microvac drops only its own record. */
    async deleteOrArchive() {},

    /** @param {{ providerConfig?: VaultRuntime | null }} [input] */
    async healthCheck(input) {
      const providerConfig = input?.providerConfig ?? null;
      if (!providerConfig) {
        return { provider: PROVIDER_ID, status: "ok", message: "Bitwarden provider running (plugin)" };
      }
      let config;
      try {
        config = parseVaultConfig(providerConfig.config ?? {});
      } catch (error) {
        return { provider: PROVIDER_ID, status: "error", message: error instanceof Error ? error.message : "Invalid config", details: { code: "config_invalid" } };
      }
      if (!config.clientIdSecretId || !config.clientSecretSecretId) {
        return { provider: PROVIDER_ID, status: "warn", message: "Save the Bitwarden API key under Credentials.", details: { code: "credentials_missing" } };
      }
      if (sessions.has(providerConfig.id)) {
        return { provider: PROVIDER_ID, status: "ok", message: "Unlocked.", details: { code: "vault_unlocked", unlockMode: config.unlockMode } };
      }
      if (config.unlockMode === "automatic" && config.masterPasswordSecretId) {
        try {
          await session(providerConfig, config, "health_check");
          return { provider: PROVIDER_ID, status: "ok", message: "Unlocked automatically.", details: { code: "vault_unlocked", unlockMode: config.unlockMode } };
        } catch (error) {
          return { provider: PROVIDER_ID, status: "error", message: error instanceof Error ? error.message : "Automatic unlock failed", details: { code: "unlock_failed" } };
        }
      }
      return {
        provider: PROVIDER_ID,
        status: "warn",
        message: "Sealed: a human must unlock the vault. Runs that need it wait.",
        details: { code: "vault_sealed", unlockMode: config.unlockMode },
      };
    },

    /** @param {{ action: string, input: Record<string, unknown>, providerConfig: VaultRuntime, actor: { userId: string | null } }} input */
    async runAction(input) {
      const action = actions[input.action];
      if (!action) throw clientError("invalid_request", input.action, `Unknown Bitwarden vault action: ${input.action}`);
      return action(input);
    },

    /** Syncs every unlocked vault (the plugin calls it every 5 minutes). */
    async syncUnlocked() {
      for (const [vaultId, open] of sessions) {
        if (now() - open.lastSync < SYNC_INTERVAL_MS - 1000) continue;
        try {
          await sync(deps.bw(appDataDir(vaultId)), open.session, vaultId);
        } catch (error) {
          // A network failure keeps the session; a lock or logout seals the vault.
          if (error instanceof BwCommandError && /vault is locked|not logged in|session key is invalid/i.test(error.message)) {
            sessions.delete(vaultId);
          }
        }
      }
    },

    /** Forgets every session (plugin stop). */
    sealAll() {
      sessions.clear();
    },
  };
}
