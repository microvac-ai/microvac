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

  it("shows the license notice and an empty state with no report yet", async () => {
    fake.get = (path) => (path.includes("/archify/reports") ? { reports: [] } : []);
    mount();
    await flush();
    expect(container.textContent).toContain("server/doc/archify-distribution/README.md");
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
});
