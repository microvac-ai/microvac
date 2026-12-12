// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useInboxBadge } from "./useInboxBadge";

const state = vi.hoisted(() => ({
  get: vi.fn(),
  getAllCompanies: vi.fn(),
  companies: [] as Array<{ id: string }>,
}));
vi.mock("../api/sidebarBadges", () => ({
  sidebarBadgesApi: { get: state.get, getAllCompanies: state.getAllCompanies },
}));
vi.mock("../context/CompanyContext", () => ({
  useCompany: () => ({ companies: state.companies }),
}));

let root: Root, container: HTMLDivElement, client: QueryClient;

function Probe({ companyId, allCompanies }: { companyId: string | null; allCompanies?: boolean }) {
  const badge = useInboxBadge(companyId, allCompanies);
  return <output>{badge.inbox}</output>;
}

async function render(props: { companyId: string | null; allCompanies?: boolean }) {
  await act(async () => root.render(
    <QueryClientProvider client={client}><Probe {...props} /></QueryClientProvider>,
  ));
}

async function waitForOutput(text: string) {
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(container.querySelector("output")?.textContent).toBe(text);
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.get.mockReset();
  state.getAllCompanies.mockReset();
  state.companies = [{ id: "c1" }, { id: "c2" }];
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear(); container.remove(); vi.unstubAllGlobals();
});

describe("useInboxBadge", () => {
  it("reads the single company's badge outside All companies mode", async () => {
    state.get.mockResolvedValue({ inbox: 4, approvals: 0, failedRuns: 0, joinRequests: 0, unreadIssueIds: [] });
    await render({ companyId: "c1" });
    await waitForOutput("4");
    expect(state.get).toHaveBeenCalledWith("c1");
    expect(state.getAllCompanies).not.toHaveBeenCalled();
  });

  it("sums the aggregate endpoint's inbox count in All companies mode", async () => {
    state.getAllCompanies.mockResolvedValue({ inbox: 9, approvals: 0, failedRuns: 0, joinRequests: 0, unreadIssueIds: [] });
    await render({ companyId: null, allCompanies: true });
    await waitForOutput("9");
    expect(state.getAllCompanies).toHaveBeenCalled();
    expect(state.get).not.toHaveBeenCalled();
  });

  it("subtracts locally-archived unread issues across every company in All companies mode", async () => {
    state.getAllCompanies.mockResolvedValue({
      inbox: 9, approvals: 0, failedRuns: 0, joinRequests: 0, unreadIssueIds: ["c1-a", "c2-a"],
    });
    await render({ companyId: null, allCompanies: true });
    await waitForOutput("9");
  });
});
