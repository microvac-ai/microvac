// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FloorplanPage } from "../src/page.js";
import { fake } from "./fake-ui.js";

let container: HTMLDivElement;
let root: Root;

function mount() {
  act(() => {
    root.render(<FloorplanPage />);
  });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function selectProject(projectId: string) {
  const select = container.querySelector("select") as HTMLSelectElement;
  act(() => {
    select.value = projectId;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function click(selector: string) {
  const el = container.querySelector(selector) as HTMLElement;
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

describe("FloorplanPage", () => {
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

  it("prompts to pick a project with no project selected yet", async () => {
    fake.get = (path) => (path.includes("/projects") ? [{ id: "p1", name: "Naoki Card" }] : { reports: [] });
    mount();
    await flush();
    expect(container.textContent).toContain("Choose a project");
    expect(container.querySelector("option[value='p1']")?.textContent).toBe("Naoki Card");
  });

  it("shows an empty state with no report yet for the selected project", async () => {
    fake.get = (path) => (path.includes("/projects") ? [{ id: "p1", name: "Naoki Card" }] : { reports: [] });
    mount();
    await flush();
    selectProject("p1");
    await flush();
    expect(container.textContent).toContain("No Floorplan map yet");
    expect(fake.calls.some((call) => call[0] === "get" && String(call[1]).includes("/floorplan/reports?projectId=p1"))).toBe(true);
  });

  it("renders a successful report's provenance and its map in a sandboxed iframe", async () => {
    fake.get = (path) =>
      path.includes("/projects")
        ? [{ id: "p1", name: "Naoki Card" }]
        : {
            reports: [
              {
                id: "r1",
                companyId: "c1",
                projectId: "p1",
                repository: "/repos/naoki-card",
                commitSha: "a".repeat(40),
                floorplanVersion: "0.11.0",
                generatedAt: "2026-12-14T00:00:00.000Z",
                ok: true,
                refusalReason: null,
                findings: { html: "<html><body>map</body></html>" },
                createdAt: "2026-12-14T00:00:00.000Z",
              },
            ],
          };
    mount();
    await flush();
    selectProject("p1");
    await flush();
    const card = container.querySelector("[data-floorplan-report='r1']");
    expect(card?.textContent).toContain("0.11.0");
    expect(card?.textContent).toContain("a".repeat(40));
    expect(card?.querySelector('[role="alert"]')).toBeNull();
    const iframe = card?.querySelector("iframe[data-floorplan-map='r1']") as HTMLIFrameElement;
    expect(iframe).toBeTruthy();
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe.getAttribute("srcdoc")).toBe("<html><body>map</body></html>");
  });

  it("renders a refused report's reason as a visible error, not a fabricated map", async () => {
    fake.get = (path) =>
      path.includes("/projects")
        ? [{ id: "p1", name: "Naoki Card" }]
        : {
            reports: [
              {
                id: "r2",
                companyId: "c1",
                projectId: "p1",
                repository: "/repos/naoki-card",
                commitSha: null,
                floorplanVersion: "0.11.0",
                generatedAt: "2026-12-14T00:00:00.000Z",
                ok: false,
                refusalReason: "claude_cli_failed",
                findings: null,
                createdAt: "2026-12-14T00:00:00.000Z",
              },
            ],
          };
    mount();
    await flush();
    selectProject("p1");
    await flush();
    const card = container.querySelector("[data-floorplan-report='r2']");
    expect(card?.querySelector('[role="alert"]')?.textContent).toContain("claude_cli_failed");
    expect(card?.querySelector("iframe")).toBeNull();
  });

  it("requests a new Floorplan run for the selected project and shows only the stable reason on error", async () => {
    fake.get = (path) => (path.includes("/projects") ? [{ id: "p1", name: "Naoki Card" }] : { reports: [] });
    fake.post = () => {
      throw { body: { error: "Floorplan generation was refused", reason: "floorplan_output_missing" } };
    };
    mount();
    await flush();
    selectProject("p1");
    await flush();
    click("button");
    await flush();
    expect(
      fake.calls.some((call) => call[0] === "post" && call[1] === "/companies/c1/floorplan/reports" && (call[2] as { projectId: string }).projectId === "p1"),
    ).toBe(true);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("floorplan_output_missing");
  });
});
