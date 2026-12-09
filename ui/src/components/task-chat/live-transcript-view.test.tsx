// @vitest-environment jsdom

import fs from "node:fs";
import path from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { TranscriptEntry } from "@/adapters";
import { hermesLocalUIAdapter } from "@/adapters/hermes-local";
import { ThemeProvider } from "@/context/ThemeContext";
import { appendTranscriptEntries } from "@/adapters/transcript";
import { TaskChatLiveTail } from "./TaskChatLiveTail";
import { TaskChatLiveTranscript } from "./live-transcript-view";
import { transcriptToTaskChatItems } from "./transcript-adapter";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A Hermes run recorded with `--format stream-json` (ADR 0029): one read_file
// call on /tmp, its result, then the streamed answer.
const FIXTURE = path.resolve(
  __dirname,
  "../../../../packages/adapters/hermes/src/__fixtures__/stream-json-success.jsonl",
);

function hermesRunEntries(): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [];
  for (const line of fs.readFileSync(FIXTURE, "utf8").split("\n").filter(Boolean)) {
    appendTranscriptEntries(entries, hermesLocalUIAdapter.parseStdoutLine(line, "2026-12-08T12:00:00.000Z"));
  }
  return entries;
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

function render(runId: string) {
  const items = transcriptToTaskChatItems(hermesRunEntries(), { runId, running: true });
  const tree = (
    <ThemeProvider>
      <TaskChatLiveTranscript runId={runId} header={(toggle) => <div data-testid="header">{toggle}</div>}>
        <TaskChatLiveTail items={items} />
      </TaskChatLiveTranscript>
    </ThemeProvider>
  );
  if (!root) {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  }
  act(() => root!.render(tree));
}

function toggle(): HTMLButtonElement {
  const button = container!.querySelector<HTMLButtonElement>("[data-testid='task-chat-live-view-toggle']");
  if (!button) throw new Error("toggle not rendered");
  return button;
}

function click(button: HTMLButtonElement) {
  act(() => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

const toolDetails = () => container!.querySelectorAll("[data-testid='task-chat-runner-activity-detail']");

describe("live transcript compact / detailed view", () => {
  it("shows the streamed text and one rolling activity row in the compact view by default", () => {
    render("run-1");
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
    expect(toggle().textContent).toBe("Detailed view");
    expect(container!.textContent).toContain("/tmp contient 3 entrées");
    expect(container!.querySelector("[data-testid='task-chat-runner-activity-list']")).toBeNull();
    expect(toolDetails()).toHaveLength(0);
  });

  it("expands every tool call with its input and result in the detailed view, and goes back", () => {
    render("run-1");
    click(toggle());
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(toggle().textContent).toBe("Compact view");
    const details = [...toolDetails()].map((node) => node.textContent ?? "");
    expect(details).toHaveLength(1);
    expect(details[0]).toContain('"path": "/tmp"');
    expect(details[0]).toContain("notes.txt");

    click(toggle());
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
    expect(toolDetails()).toHaveLength(0);
  });

  it("starts the next run in the compact view", () => {
    render("run-1");
    click(toggle());
    expect(toolDetails()).toHaveLength(1);
    render("run-2");
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
    expect(toolDetails()).toHaveLength(0);
  });

  it("hides the toggle when no run streams", () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root!.render(
      <TaskChatLiveTranscript runId={null} header={(t) => <div>{t}</div>}>
        <span />
      </TaskChatLiveTranscript>,
    ));
    expect(container.querySelector("[data-testid='task-chat-live-view-toggle']")).toBeNull();
  });
});
