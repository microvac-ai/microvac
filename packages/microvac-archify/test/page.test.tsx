// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ArchifyPage } from "../src/page.js";
import { fake } from "./fake-ui.js";

let container: HTMLDivElement;
let root: Root;

function mount() {
  act(() => {
    root.render(<ArchifyPage />);
  });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function click(selector: string) {
  const el = container.querySelector(selector) as HTMLElement;
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function selectOption(selector: string, value: string) {
  const el = container.querySelector(selector) as HTMLSelectElement;
  act(() => {
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("ArchifyPage", () => {
  beforeEach(() => {
    fake.reset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("shows an empty state without the license notice on the report page", async () => {
    fake.get = (path) => (path.includes("/archify/reports") ? { reports: [] } : []);
    mount();
    await flush();
    expect(container.textContent).not.toContain("server/doc/archify-distribution/README.md");
    expect(container.textContent).toContain("No analysis yet.");
  });

  it("renders a successful report's provenance", async () => {
    fake.get = (path) =>
      path.includes("/archify/reports")
        ? {
            reports: [
              {
                id: "r1",
                companyId: "c1",
                repository: "/trusted/root",
                commitSha: "a".repeat(40),
                archifyVersion: "3.3.5",
                analyzedAt: "2026-12-13T00:00:00.000Z",
                ok: true,
                refusalReason: null,
                findings: { findings: [] },
                createdAt: "2026-12-13T00:00:00.000Z",
              },
            ],
          }
        : [];
    mount();
    await flush();
    expect(container.querySelector("[data-archify-report='r1']")?.textContent).toContain("3.3.5");
    expect(container.querySelector("[data-archify-report='r1']")?.textContent).toContain("a".repeat(40));
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("renders a refused report's reason as a visible error, not a fabricated success", async () => {
    fake.get = (path) =>
      path.includes("/archify/reports")
        ? {
            reports: [
              {
                id: "r2",
                companyId: "c1",
                repository: "/trusted/root",
                commitSha: null,
                archifyVersion: "3.3.5",
                analyzedAt: "2026-12-13T00:00:00.000Z",
                ok: false,
                refusalReason: "executor_unavailable",
                findings: null,
                createdAt: "2026-12-13T00:00:00.000Z",
              },
            ],
          }
        : [];
    mount();
    await flush();
    const row = container.querySelector("[data-archify-report='r2']");
    expect(row?.querySelector('[role="alert"]')?.textContent).toContain("executor_unavailable");
  });

  it("requests a new analysis and shows only the stable reason on error, never a fake success", async () => {
    fake.get = (path) => {
      if (path.includes("/archify/reports")) return { reports: [] };
      if (path.includes("/workspaces")) return [{ id: "w1", name: "main", cwd: "/repos/fixture" }];
      if (path.includes("/projects")) return [{ id: "p1", name: "fixture" }];
      return [];
    };
    fake.post = () => {
      throw { body: { error: "Archify analysis was refused", reason: "cgroup_delegation_unavailable" } };
    };
    mount();
    await flush();
    selectOption('select[aria-label="Project"]', "p1");
    await flush();
    click("button");
    await flush();
    expect(fake.calls.some((call) => call[0] === "post" && call[1] === "/companies/c1/archify/reports")).toBe(true);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("cgroup_delegation_unavailable");
  });

  describe("full-screen report (MON-1803)", () => {
    const okReport = {
      id: "r1",
      companyId: "c1",
      projectWorkspaceId: "w1",
      repository: "/repos/fixture",
      commitSha: "a".repeat(40),
      archifyVersion: "3.3.5",
      analyzedAt: "2026-12-13T00:00:00.000Z",
      ok: true,
      refusalReason: null,
      html: "<html><body>diagram</body></html>",
      createdAt: "2026-12-13T00:00:00.000Z",
    };

    it("lists a report with a board link to its full-screen page and a new tab link, and no modal", async () => {
      fake.get = (path) => (path.includes("/archify/reports") ? { reports: [okReport] } : []);
      mount();
      await flush();
      const row = container.querySelector("[data-archify-report='r1']")!;
      const view = row.querySelector<HTMLAnchorElement>("a[data-archify-view-report]")!;
      expect(view.getAttribute("href")).toBe("/MON/archify/reports/r1");
      const newTab = row.querySelector<HTMLAnchorElement>("a[target='_blank']")!;
      expect(newTab.getAttribute("href")).toBe("/MON/archify/reports/r1");
      expect(newTab.getAttribute("rel")).toContain("noopener");
      expect(container.querySelector("iframe")).toBeNull();
      expect(container.querySelector(".fixed")).toBeNull();
    });

    it("shows the report's diagram over the whole content area, its provenance and way back in the top bar trail", async () => {
      fake.get = (path) => (path === "/companies/c1/archify/reports/r1" ? okReport : undefined);
      fake.pathname = "/MON/archify/reports/r1";
      mount();
      await flush();
      const view = container.querySelector("[data-archify-report-view='r1']")!;
      expect(view.hasAttribute("data-board-fullbleed")).toBe(true);
      expect(view.className).toContain("h-[calc(100dvh-7rem)]");
      expect(view.className).toContain("md:h-full");
      const iframe = view.querySelector("iframe")!;
      expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
      expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
      expect(iframe.getAttribute("allow")).toContain("clipboard-read 'none'");
      expect(iframe.getAttribute("srcdoc")).toBe(okReport.html);
      expect(iframe.className).toContain("flex-1");
      expect(iframe.className).not.toContain("rounded");
      // No bar of its own: no back link, no new tab link over the diagram.
      expect(view.querySelector("a")).toBeNull();
      expect(fake.breadcrumbs).toEqual([
        { label: "Archify", href: "/archify" },
        { label: expect.stringContaining(`fixture · ${"a".repeat(12)} · 3.3.5`) },
      ]);
    });

    it("shows a refused report's reason instead of a diagram", async () => {
      fake.get = () => ({ ...okReport, ok: false, html: null, refusalReason: "run_failed" });
      fake.pathname = "/MON/archify/reports/r1";
      mount();
      await flush();
      expect(container.querySelector("iframe")).toBeNull();
      expect(container.querySelector('[role="alert"]')?.textContent).toContain("run_failed");
    });
  });
});
