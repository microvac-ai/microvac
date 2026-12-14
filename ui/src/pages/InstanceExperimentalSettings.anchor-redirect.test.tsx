// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InstanceExperimentalSettings } from "./InstanceExperimentalSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../context/BreadcrumbContext", () => ({
  useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }),
}));

vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompany: { issuePrefix: "MON" } }),
}));

vi.mock("@/hooks/useExperimentalSettings", () => ({
  useExperimentalSettings: () => ({
    query: {
      isLoading: false,
      isFetching: false,
      error: null,
      data: {
        enableMuse: false,
        enableGrokBot: false,
        enableOpenAiDot: false,
        enableAntigravitySwarm: false,
        enableCloudTrialInference: false,
        managedKeys: {},
      },
    },
    toggleMutation: { mutate: vi.fn(), isPending: false },
    actionError: null,
  }),
}));

function DestinationProbe({ label }: { label: string }) {
  return <div data-testid="destination">{label}</div>;
}

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  queryClient.clear();
  vi.clearAllMocks();
});

function renderAt(initialEntry: string, destinationPath: string, destinationLabel: string) {
  root = createRoot(container);
  root.render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/MON/company/settings/instance/experimental" element={<InstanceExperimentalSettings />} />
          <Route path={destinationPath} element={<DestinationProbe label={destinationLabel} />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/**
 * MON-1632.7: a bookmarked `#experimental-<key>` anchor for a key the
 * taxonomy moved off this page must redirect to the page that now owns it,
 * keeping the anchor so the destination scrolls to the right card. A key
 * still owned by Experimental renders this page as-is.
 */
describe("InstanceExperimentalSettings anchor redirects (MON-1632.7)", () => {
  it("redirects a Connections-owned anchor (e.g. enableChatConnectors) to /MON/company/settings/connections", async () => {
    await act(async () => {
      renderAt(
        "/MON/company/settings/instance/experimental#experimental-enableChatConnectors",
        "/MON/company/settings/connections",
        "connections",
      );
    });

    expect(container.querySelector('[data-testid="destination"]')?.textContent).toBe("connections");
  });

  it("redirects a Developer-owned anchor (e.g. enableSmokeLab) to /MON/company/settings/instance/developer, keeping the company prefix (MON-1699)", async () => {
    await act(async () => {
      renderAt(
        "/MON/company/settings/instance/experimental#experimental-enableSmokeLab",
        "/MON/company/settings/instance/developer",
        "developer",
      );
    });

    expect(container.querySelector('[data-testid="destination"]')?.textContent).toBe("developer");
  });

  it("stays on the Experimental page for a key it still owns (e.g. enableMuse)", async () => {
    await act(async () => {
      renderAt(
        "/MON/company/settings/instance/experimental#experimental-enableMuse",
        "/MON/company/settings/connections",
        "connections",
      );
    });

    expect(container.querySelector('[data-testid="destination"]')).toBeNull();
    expect(container.querySelector("#experimental-features-heading")).not.toBeNull();
  });
});
