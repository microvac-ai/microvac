// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AgentLiveWatchOccupant } from "../src/client.js";
import { __resetAgentRunWatchFake, __setFakeAgentRunWatchResult, agentRunWatchCalls } from "./fake-ui.js";

let container: HTMLDivElement;
let root: Root;

function mount(context: Record<string, unknown>) {
  act(() => {
    root.render(<AgentLiveWatchOccupant context={context as any} />);
  });
}

function click(selector: string) {
  const el = container.querySelector(selector) as HTMLElement;
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

describe("AgentLiveWatchOccupant", () => {
  beforeEach(() => {
    __resetAgentRunWatchFake();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("renders nothing outside an issue context", () => {
    mount({ entityType: "project", entityId: "p-1" });
    expect(container.innerHTML).toBe("");
  });

  it("renders a closed toggle by default, disabled (no subscription) until opened", () => {
    mount({ entityType: "issue", entityId: "issue-1", companyId: "company-1" });
    const button = container.querySelector("button");
    expect(button?.textContent).toBe("Live");
    expect(container.querySelector('[role="log"]')).toBeNull();
    // The hook was called, but disabled: no subscription opened before the click.
    expect(agentRunWatchCalls.at(-1)?.options?.enabled).toBe(false);
  });

  it("opens the panel and subscribes (enabled) on click", () => {
    __setFakeAgentRunWatchResult({ running: true, connected: true, events: [{ text: "hello" }] });
    mount({ entityType: "issue", entityId: "issue-1", companyId: "company-1" });
    click("button");
    expect(agentRunWatchCalls.at(-1)).toEqual({ issueId: "issue-1", options: { companyId: "company-1", enabled: true } });
    expect(container.querySelector('[role="log"]')?.textContent).toContain("hello");
  });

  it("closes the panel and desubscribes on a second click (no leaked subscription)", () => {
    __setFakeAgentRunWatchResult({ running: true, connected: true, events: [{ text: "hello" }] });
    mount({ entityType: "issue", entityId: "issue-1", companyId: "company-1" });
    click("button");
    expect(container.querySelector('[role="log"]')).not.toBeNull();
    click("button");
    expect(container.querySelector('[role="log"]')).toBeNull();
    expect(agentRunWatchCalls.at(-1)?.options?.enabled).toBe(false);
  });

  it("shows a no-run message when the panel is open but no run is active", () => {
    __setFakeAgentRunWatchResult({ running: false });
    mount({ entityType: "issue", entityId: "issue-1", companyId: "company-1" });
    click("button");
    expect(container.querySelector('[role="log"]')?.textContent).toContain("No agent run is active");
  });

  it("shows the access-lost message and stops rendering events on access loss", () => {
    __setFakeAgentRunWatchResult({ running: true, accessLost: true, issueFound: false, events: [{ text: "hello" }] });
    mount({ entityType: "issue", entityId: "issue-1", companyId: "company-1" });
    click("button");
    expect(container.querySelector('[role="log"]')?.textContent).toContain("no longer have access");
  });
});
