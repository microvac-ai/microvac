// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MicrovacGlobalPolicies, MicrovacGlobalPolicyChange } from "@paperclipai/shared";
import { ApiError } from "@/api/client";
import { GlobalPoliciesSettings } from "./GlobalPoliciesSettings";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  changes: vi.fn(),
  switchPolicy: vi.fn(),
  setBreadcrumbs: vi.fn(),
}));
vi.mock("@/api/microvacGlobalPolicies", () => ({
  microvacGlobalPoliciesApi: { list: mocks.list, changes: mocks.changes, switch: mocks.switchPolicy },
}));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: mocks.setBreadcrumbs }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const policies: MicrovacGlobalPolicies = {
  revision: 3,
  policies: [
    {
      id: "ci-script-monitor",
      title: "CI watched by a script",
      instructions: "x".repeat(40),
      enforcement: "server",
      defaultEnabled: true,
      enabled: true,
      changedAt: "2026-12-01T10:00:00.000Z",
      changedBy: { type: "user", id: "antoine" },
    },
  ],
};

let root: Root | undefined;
let container: HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.changes.mockResolvedValue({ changes: [] });
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

function mount(initialEntry = "/company/settings/instance/global-policies") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(container);
  act(() =>
    root!.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(MemoryRouter, { initialEntries: [initialEntry] }, createElement(GlobalPoliciesSettings)),
      ),
    ),
  );
}

async function renderPage(initialEntry?: string) {
  mount(initialEntry);
  await vi.waitFor(() => expect(container.querySelector('[data-testid="global-policy-ci-script-monitor"]')).not.toBeNull());
}

function button(label: string) {
  return [...container.querySelectorAll("button")].find((node) => node.textContent === label);
}

describe("GlobalPoliciesSettings", () => {
  it("lists a policy with its enforcement badge, token weight and last switch", async () => {
    mocks.list.mockResolvedValue(policies);
    await renderPage();
    const row = container.querySelector('[data-testid="global-policy-ci-script-monitor"]')!;
    expect(row.textContent).toContain("CI watched by a script");
    expect(row.textContent).toContain("Server-enforced");
    expect(row.textContent).toContain("~10 tokens");
    expect(row.textContent).toContain("user antoine");
    expect(container.textContent).toContain("Total weight: ~10 tokens");
  });

  it("switches a policy off with the current revision and refreshes the list", async () => {
    mocks.list.mockResolvedValue(policies);
    await renderPage();
    mocks.switchPolicy.mockResolvedValue({
      changed: true,
      revision: 4,
      policy: { ...policies.policies[0], enabled: false },
      change: { number: 1, policyId: "ci-script-monitor", enabled: false, previousEnabled: true, revision: 4, actor: { type: "user", id: "antoine" }, at: "2026-12-01T11:00:00.000Z" },
    });
    mocks.list.mockResolvedValue({ ...policies, revision: 4, policies: [{ ...policies.policies[0], enabled: false }] });

    const toggle = container.querySelector('button[role="switch"]') as HTMLButtonElement;
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    act(() => toggle.click());
    await flush();

    expect(mocks.switchPolicy).toHaveBeenCalledWith("ci-script-monitor", { enabled: false, expectedRevision: 3 });
    await vi.waitFor(() => expect(container.querySelector('button[role="switch"]')!.getAttribute("aria-checked")).toBe("false"));
  });

  it("reloads the list on a stale-revision conflict instead of leaving it stuck", async () => {
    mocks.list.mockResolvedValueOnce(policies).mockResolvedValue({ ...policies, revision: 5 });
    mocks.switchPolicy.mockRejectedValue(
      new ApiError("Global policies changed meanwhile; reload them and try again", 409, {
        error: "Global policies changed meanwhile; reload them and try again",
        code: "global_policies_revision_mismatch",
      }),
    );
    await renderPage();
    const toggle = container.querySelector('button[role="switch"]') as HTMLButtonElement;
    act(() => toggle.click());
    await flush();

    await vi.waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
    await vi.waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  });

  it("says why the list cannot load", async () => {
    mocks.list.mockRejectedValue(new ApiError("Instance admin access required", 403, { error: "Instance admin access required" }));
    mount();
    await vi.waitFor(() => expect(container.textContent).not.toContain("Loading policies"));
    expect(container.querySelector('[data-testid="global-policy-ci-script-monitor"]')).toBeNull();
  });

  it("pages the changes journal older with before, newest first", async () => {
    mocks.list.mockResolvedValue(policies);
    const page1: MicrovacGlobalPolicyChange[] = Array.from({ length: 50 }, (_, i) => ({
      number: 100 - i,
      policyId: "ci-script-monitor",
      enabled: i % 2 === 0,
      previousEnabled: i % 2 !== 0,
      revision: 100 - i,
      actor: { type: "user", id: "antoine" },
      at: "2026-12-01T10:00:00.000Z",
    }));
    const page2: MicrovacGlobalPolicyChange[] = [
      { number: 49, policyId: "ci-script-monitor", enabled: false, previousEnabled: true, revision: 49, actor: { type: "agent", id: "takumi" }, at: "2026-11-30T10:00:00.000Z" },
    ];
    mocks.changes.mockImplementation(async ({ before }: { before?: number } = {}) =>
      before === undefined ? { changes: page1 } : { changes: page2 },
    );
    mount("/company/settings/instance/global-policies?tab=changes");
    await vi.waitFor(() => expect(container.querySelectorAll("li").length).toBe(50));

    const loadOlder = button("Load older changes")!;
    act(() => loadOlder.click());
    await flush();

    expect(mocks.changes).toHaveBeenLastCalledWith({ limit: 50, before: 51 });
    await vi.waitFor(() => expect(container.querySelectorAll("li").length).toBe(51));
    expect(container.textContent).toContain("agent takumi");
    expect(button("Load older changes")).toBeUndefined();
  });
});
