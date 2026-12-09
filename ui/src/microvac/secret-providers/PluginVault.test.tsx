// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CompanySecretProviderConfig, SecretProviderVaultPanel } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock("@/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/client")>();
  return { ...actual, api: { ...actual.api, post: mocks.post } };
});

import {
  isImportableProvider,
  PluginVaultActions,
  PluginVaultConfigFields,
  pluginVaultConfigFromValues,
  pluginVaultFormValues,
} from "./PluginVault";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement;

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

const panel: SecretProviderVaultPanel = {
  guide: ["Create a dedicated account."],
  configFields: [
    { key: "region", label: "Region", type: "select", defaultValue: "us", options: [{ value: "us", label: "US" }, { value: "eu", label: "EU" }] },
    { key: "collectionId", label: "Collection id", type: "text", required: true },
  ],
  actions: [
    { id: "unlock", label: "Unlock", whenHealthCode: "vault_sealed", fields: [{ key: "password", label: "Master password", type: "password", required: true }] },
    { id: "lock", label: "Lock", fields: [] },
  ],
};

function vault(overrides: Partial<CompanySecretProviderConfig> = {}): CompanySecretProviderConfig {
  return {
    id: "v-1",
    companyId: "c-1",
    provider: "bitwarden_password_manager",
    displayName: "Team vault",
    status: "ready",
    isDefault: true,
    config: {},
    healthStatus: "warning",
    healthMessage: "sealed",
    healthCheckedAt: null,
    healthDetails: { code: "vault_sealed", message: "sealed" },
    ...overrides,
  } as CompanySecretProviderConfig;
}

function render(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(container);
  act(() => root!.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
}

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === label);

describe("plugin vault panel (ADR 0023)", () => {
  it("builds the form values from defaults and the stored config, and sends trimmed non-empty ones", () => {
    expect(pluginVaultFormValues(panel, { collectionId: "col", ignored: 3 })).toEqual({ region: "us", collectionId: "col" });
    expect(pluginVaultConfigFromValues({ region: "eu", collectionId: "  col ", serverUrl: " " })).toEqual({ region: "eu", collectionId: "col" });
  });

  it("imports from AWS and plugin vaults only", () => {
    expect(isImportableProvider("aws_secrets_manager")).toBe(true);
    expect(isImportableProvider("bitwarden_password_manager")).toBe(true);
    expect(isImportableProvider("local_encrypted")).toBe(false);
  });

  it("draws the guide and the config fields the provider describes", () => {
    const onChange = vi.fn();
    render(<PluginVaultConfigFields panel={panel} values={{ region: "us" }} onChange={onChange} />);
    expect(container.textContent).toContain("Create a dedicated account.");
    type(container.querySelector<HTMLInputElement>("#plugin-vault-config-collectionId")!, "col-1");
    expect(onChange).toHaveBeenLastCalledWith({ region: "us", collectionId: "col-1" });
  });

  it("unlocks a sealed vault through the action route, with a masked field", async () => {
    mocks.post.mockResolvedValue({ status: "unlocked", wokenRuns: 2 });
    const onDone = vi.fn();
    render(<PluginVaultActions config={vault()} panel={panel} onDone={onDone} />);
    act(() => button("Unlock")!.click());
    const field = container.querySelector<HTMLInputElement>('input[type="password"]')!;
    type(field, "fake-pw");
    await act(async () => {
      container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(mocks.post).toHaveBeenCalledWith(
      "/microvac/companies/c-1/secret-provider-configs/v-1/actions/unlock",
      { password: "fake-pw" },
    );
    expect(container.querySelector("form")).toBeNull();
    expect(container.textContent).toContain("2 waiting runs resume");
    expect(onDone).toHaveBeenCalled();
  });

  it("hides the unlock action once the vault is open", () => {
    render(<PluginVaultActions config={vault({ healthDetails: { code: "provider_ready", message: "ok" } })} panel={panel} onDone={() => {}} />);
    expect(button("Unlock")).toBeUndefined();
    expect(button("Lock")).toBeDefined();
  });
});
