// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { SecretRequestInteraction } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));

vi.mock("@/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/client")>();
  return { ...actual, api: { ...actual.api, post: mocks.post, get: mocks.get } };
});
vi.mock("@/components/MarkdownBody", () => ({
  MarkdownBody: ({ children }: { children: string }) => <div data-markdown>{children}</div>,
}));

import { SecretRequestCardBody, secretRequestSummary } from "./SecretRequestCard";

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

function request(overrides: Partial<SecretRequestInteraction> = {}): SecretRequestInteraction {
  return {
    id: "card-1",
    companyId: "company-1",
    issueId: "issue-1",
    kind: "request_secret",
    status: "pending",
    continuationPolicy: "wake_assignee",
    title: null,
    summary: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    payload: {
      version: 1,
      name: "openai/api-key",
      description: "OpenAI key",
      justification: "The embeddings job needs it.",
      envKey: "OPENAI_API_KEY",
      suggestedScope: { kind: "requester" },
      requesterAgentId: "agent-1",
    },
    result: null,
    ...overrides,
  } as SecretRequestInteraction;
}

function render(interaction: SecretRequestInteraction) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(container);
  act(() => root!.render(<QueryClientProvider client={client}><SecretRequestCardBody interaction={interaction} /></QueryClientProvider>));
}

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("SecretRequestCardBody", () => {
  it("masks the value and sends it only to the fulfil route, with the chosen scope", async () => {
    mocks.post.mockResolvedValue(request({ status: "answered" }));
    render(request());
    const field = container.querySelector<HTMLInputElement>('input[aria-label="Secret value"]')!;
    expect(field.type).toBe("password");
    expect(container.textContent).toContain("The embeddings job needs it.");
    expect(container.textContent).toContain("OPENAI_API_KEY");

    type(field, "sk-test");
    act(() => [...container.querySelectorAll("button")].find((b) => b.textContent === "All agents")!.click());
    await act(async () => {
      container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledWith(
      "/microvac/issues/issue-1/secret-requests/card-1/fulfil",
      { value: "sk-test", scope: { kind: "all" } },
    );
    expect(field.value).toBe("");
  });

  it("refuses with a reason", async () => {
    mocks.post.mockResolvedValue(request({ status: "rejected" }));
    render(request());
    act(() => [...container.querySelectorAll("button")].find((b) => b.textContent === "Refuse…")!.click());
    type(container.querySelector<HTMLInputElement>('input[aria-label="Reason (optional)"]')!, "Not now");
    await act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === "Refuse")!.click());
    expect(mocks.post).toHaveBeenCalledWith("/microvac/issues/issue-1/secret-requests/card-1/refuse", { reason: "Not now" });
  });

  it("shows the outcome once resolved, never a value field", () => {
    const set = request({
      status: "answered",
      result: {
        version: 1, outcome: "set", reason: null, secretId: "s-1", secretName: "openai/api-key", envKey: "OPENAI_API_KEY",
        scope: { kind: "all" }, boundAgentIds: [], conflictAgentIds: [],
      },
    } as Partial<SecretRequestInteraction>);
    render(set);
    expect(container.querySelector("input")).toBeNull();
    expect(container.textContent).toContain("Secret saved in the vault · All agents");
    expect(secretRequestSummary(set)).toBe("Secret requested: openai/api-key · Secret saved in the vault");
  });

  it("asks for a vault's master password without a scope picker (ADR 0023)", async () => {
    mocks.post.mockResolvedValue(request({ status: "answered" }));
    const base = request();
    render(request({
      payload: { ...base.payload, name: "vault/unlock", vaultUnlock: { providerConfigId: "v-1", provider: "bitwarden_password_manager", vaultName: "Team vault" } },
    } as Partial<SecretRequestInteraction>));
    expect(container.textContent).toContain("Unlock the vault Team vault");
    expect(container.textContent).not.toContain("All agents");
    const field = container.querySelector<HTMLInputElement>('input[aria-label="Master password"]')!;
    expect(field.type).toBe("password");
    type(field, "fake-pw");
    await act(async () => {
      container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(mocks.post).toHaveBeenCalledWith(
      "/microvac/issues/issue-1/secret-requests/card-1/fulfil",
      { value: "fake-pw", scope: { kind: "requester" } },
    );
    expect(field.value).toBe("");
  });
});
