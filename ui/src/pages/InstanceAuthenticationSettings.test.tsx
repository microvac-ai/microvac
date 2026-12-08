// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MicrovacAuthenticationStatus } from "@paperclipai/shared";
import { ApiError } from "@/api/api-error";
import { InstanceAuthenticationSettings } from "./InstanceAuthenticationSettings";
import { AssistantConnection } from "./apps/AssistantConnection";

const mocks = vi.hoisted(() => ({
  authentication: vi.fn(),
  updateAuthentication: vi.fn(),
  startup: vi.fn(),
  setup: vi.fn(),
  connections: vi.fn(),
  isAdmin: true,
}));
vi.mock("@/api/microvacConfig", () => ({
  microvacConfigApi: {
    authentication: mocks.authentication,
    updateAuthentication: mocks.updateAuthentication,
    startup: mocks.startup,
    decideStartup: vi.fn(),
  },
}));
vi.mock("@/api/publicMcp", () => ({ publicMcpApi: { setup: mocks.setup, connections: mocks.connections, revoke: vi.fn() } }));
vi.mock("@/microvac/updates/useCoreUpdates", () => ({ useIsInstanceAdmin: () => mocks.isAdmin }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "c1", selectedCompany: { id: "c1", name: "Acme", logoUrl: null, issuePrefix: "ACM" } }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function localStatus(overrides: Partial<MicrovacAuthenticationStatus> = {}): MicrovacAuthenticationStatus {
  return {
    deploymentMode: { value: "local_trusted", source: "file", envVar: null },
    exposure: { value: "private", source: "file", envVar: null },
    publicUrl: { value: null, source: "default", envVar: null },
    baseUrlMode: { value: "auto", source: "file", envVar: null },
    signUpDisabled: { value: false, source: "file", envVar: null },
    allowedHostnames: { value: [], source: "default", envVar: null },
    running: { deploymentMode: "local_trusted", exposure: "private", publicUrl: null },
    editable: true,
    accounts: { users: 0, instanceAdmins: 0 },
    mcp: {
      available: false,
      prerequisites: [
        { id: "public_url", met: false },
        { id: "authenticated", met: false },
        { id: "instance_admin", met: false },
      ],
    },
    ...overrides,
  };
}

let root: Root | undefined;
let container: HTMLElement;

async function render(element: ReturnType<typeof createElement>, url = "/") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(MemoryRouter, { initialEntries: [url] }, element)));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isAdmin = true;
  mocks.startup.mockResolvedValue({ change: null });
  container = document.body.appendChild(document.createElement("div"));
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

describe("Settings > Authentication", () => {
  it("shows the state and the assistant connection prerequisites", async () => {
    mocks.authentication.mockResolvedValue(
      localStatus({
        mcp: {
          available: false,
          prerequisites: [
            { id: "public_url", met: true },
            { id: "authenticated", met: false },
            { id: "instance_admin", met: false },
          ],
        },
      }),
    );
    await render(createElement(InstanceAuthenticationSettings));
    const items = [...container.querySelectorAll("li[data-met]")].map((item) => [item.textContent, item.getAttribute("data-met")]);
    expect(items).toEqual([
      ["A public HTTPS URL is configured — met", "true"],
      ["The instance runs in authenticated mode — not met", "false"],
      ["A real account is instance admin — not met", "false"],
    ]);
    expect(container.textContent).toContain("Local trusted");
    expect(container.textContent).toContain("From config.json");
  });

  it("shows a value the environment sets as such, and does not let it be edited", async () => {
    mocks.authentication.mockResolvedValue(
      localStatus({ publicUrl: { value: "https://env.example.com", source: "env", envVar: "PAPERCLIP_PUBLIC_URL" } }),
    );
    await render(createElement(InstanceAuthenticationSettings));
    const input = container.querySelector<HTMLInputElement>("#auth-public-url")!;
    expect(input.value).toBe("https://env.example.com");
    expect(input.disabled).toBe(true);
    expect(container.textContent).toContain("From the environment variable PAPERCLIP_PUBLIC_URL");
    expect(container.textContent).toContain("Set by the environment variable PAPERCLIP_PUBLIC_URL: change it where the server's environment is defined");
  });

  it("saves only what changed and keeps the board claim link once the status reloads", async () => {
    mocks.authentication.mockResolvedValueOnce(localStatus()).mockResolvedValue(
      localStatus({
        deploymentMode: { value: "authenticated", source: "file", envVar: null },
        publicUrl: { value: "https://mv.example.com", source: "file", envVar: null },
      }),
    );
    mocks.updateAuthentication.mockResolvedValue({ status: "applied", changes: [], boardClaimPath: "/board-claim/abc?code=def" });
    await render(createElement(InstanceAuthenticationSettings));
    const authenticated = container.querySelector<HTMLInputElement>('input[value="authenticated"]')!;
    await act(async () => authenticated.click());
    const input = container.querySelector<HTMLInputElement>("#auth-public-url")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "https://mv.example.com");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(mocks.updateAuthentication).toHaveBeenCalledWith({ deploymentMode: "authenticated", publicUrl: "https://mv.example.com" });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mocks.authentication).toHaveBeenCalledTimes(2);
    expect(container.querySelector('a[href="/board-claim/abc?code=def"]')).not.toBeNull();
    // The state shows what the next start uses, with its source.
    expect(container.querySelector("dl")?.textContent).toContain("AuthenticatedFrom config.json");
  });

  it("says the page is for instance admins only", async () => {
    mocks.isAdmin = false;
    await render(createElement(InstanceAuthenticationSettings));
    expect(container.textContent).toContain("Only an instance admin can see and change the authentication.");
    expect(mocks.authentication).not.toHaveBeenCalled();
  });
});

describe("Assistant connection (MCP) without a public URL", () => {
  it("links an instance admin to Settings > Authentication", async () => {
    mocks.setup.mockRejectedValue(new ApiError("API route not found", 404, { error: "API route not found" }));
    await render(createElement(AssistantConnection));
    const link = container.querySelector<HTMLAnchorElement>('a[href$="/company/settings/instance/authentication"]');
    expect(link?.textContent).toBe("Open Settings > Authentication");
  });

  it("gives no link to someone who is not instance admin", async () => {
    mocks.isAdmin = false;
    mocks.setup.mockRejectedValue(new ApiError("API route not found", 404, { error: "API route not found" }));
    await render(createElement(AssistantConnection));
    expect(container.textContent).toContain("Assistant connections");
    expect(container.querySelector('a[href$="/company/settings/instance/authentication"]')).toBeNull();
  });
});
