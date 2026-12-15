// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ProjectShortcut } from "../src/project-shortcut.js";
import { fake } from "./fake-ui.js";

let container: HTMLDivElement;
let root: Root;

async function render(context: unknown) {
  act(() => {
    root.render(<ProjectShortcut context={context} />);
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const projectContext = { companyId: "c1", companyPrefix: "MON", projectId: "p1", entityType: "project" };

describe("project page shortcut (MON-1803)", () => {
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

  it("links to the full-screen page of the project's latest successful report", async () => {
    fake.get = (path) => (path === "/companies/c1/floorplan/latest-report?projectId=p1" ? { report: { id: "r7", ok: true } } : undefined);
    await render(projectContext);
    const link = container.querySelector<HTMLAnchorElement>("a[data-floorplan-project-shortcut]")!;
    expect(link.getAttribute("href")).toBe("/MON/floorplan/reports/r7");
    expect(link.textContent).toBe("Latest Floorplan map");
  });

  it("shows nothing when the project has no successful report", async () => {
    fake.get = () => ({ report: null });
    await render(projectContext);
    expect(container.querySelector("a")).toBeNull();
  });

  it("shows nothing, and asks nothing, outside a project page", async () => {
    await render({ companyId: "c1", entityType: "issue", entityId: "i1" });
    expect(container.innerHTML).toBe("");
    expect(fake.calls).toEqual([]);
  });
});
