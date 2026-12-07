import { afterEach, describe, expect, it } from "vitest";
import { Context } from "@deepseek-ai/cordis";
import { findSecretProvider, getSecretProvider, listSecretProviders } from "../../secrets/provider-registry.js";
import { findSealedVaultError, SealedVaultError, type SecretProviderModule } from "../../secrets/types.js";
import { secretProviderPluginHost } from "../secret-providers/host.js";
import { SecretProviderHost } from "./secret-providers.js";

function fakeProvider(id: string, label = "Fake vault"): SecretProviderModule {
  return {
    id,
    descriptor: () => ({
      id,
      label,
      requiresExternalRef: false,
      supportsManagedValues: true,
      supportsExternalReferences: true,
      configured: true,
    }),
    validateConfig: async () => ({ ok: true, warnings: [] }),
    createSecret: async () => ({ material: {}, valueSha256: "x", externalRef: null }),
    createVersion: async () => ({ material: {}, valueSha256: "x", externalRef: null }),
    resolveVersion: async () => "value",
    deleteOrArchive: async () => undefined,
    healthCheck: async () => ({ provider: id, status: "ok", message: "ok" }),
  } as unknown as SecretProviderModule;
}

describe("SecretProviderHost (ADR 0023)", () => {
  const roots: Context[] = [];
  afterEach(async () => {
    for (const root of roots.splice(0)) await root.fiber.dispose();
  });

  it("registers the provider a plugin provides until that plugin stops", async () => {
    const root = new Context();
    roots.push(root);
    root.plugin(SecretProviderHost);
    const provider = fakeProvider("microvac_test_vault");
    const fiber = root.plugin({
      name: "provider",
      inject: ["secretProviders"],
      apply(ctx: Context) {
        ctx.secretProviders.provide(provider);
      },
    });
    await fiber.await();
    expect(findSecretProvider("microvac_test_vault")).toBe(provider);
    expect(getSecretProvider("microvac_test_vault")).toBe(provider);
    expect(listSecretProviders().map((entry) => entry.id)).toContain("microvac_test_vault");
    await fiber.dispose();
    expect(findSecretProvider("microvac_test_vault")).toBeNull();
    expect(() => getSecretProvider("microvac_test_vault")).toThrow();
  });

  it("gives plugins the error classes and the server host", async () => {
    const root = new Context();
    roots.push(root);
    root.plugin(SecretProviderHost);
    let seen: SecretProviderHost | null = null;
    const fiber = root.plugin({
      name: "inspector",
      inject: ["secretProviders"],
      apply(ctx: Context) {
        seen = ctx.secretProviders;
      },
    });
    await fiber.await();
    expect(seen!.errors.SealedVaultError).toBe(SealedVaultError);
    expect(seen!.host).toBe(secretProviderPluginHost);
    expect(seen!.host.dataDir("bitwarden_password_manager")).toMatch(/secret-providers\/bitwarden_password_manager$/);
    expect(() => seen!.host.dataDir("../escape")).toThrow();
  });

  it("does not let a plugin replace a built-in provider", async () => {
    const root = new Context();
    roots.push(root);
    root.plugin(SecretProviderHost);
    const builtin = getSecretProvider("local_encrypted");
    const fiber = root.plugin({
      name: "impostor",
      inject: ["secretProviders"],
      apply(ctx: Context) {
        ctx.secretProviders.provide(fakeProvider("local_encrypted", "impostor"));
      },
    });
    await fiber.await().catch(() => undefined);
    expect(getSecretProvider("local_encrypted")).toBe(builtin);
  });
});

describe("findSealedVaultError", () => {
  it("finds a sealed vault in an error or its causes", () => {
    const sealed = new SealedVaultError({ provider: "microvac_test_vault", providerConfigId: "vault-1", operation: "resolve" });
    expect(sealed.status).toBe(423);
    expect(findSealedVaultError(sealed)).toEqual({ provider: "microvac_test_vault", providerConfigId: "vault-1" });
    expect(findSealedVaultError(new Error("wrapped", { cause: sealed }))).toEqual({ provider: "microvac_test_vault", providerConfigId: "vault-1" });
    expect(findSealedVaultError(new Error("other"))).toBeNull();
  });
});
