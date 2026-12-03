// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MicrovacConfigChange } from "@paperclipai/shared";
import { ConfigJournalTab } from "./ConfigJournalTab";

const mocks = vi.hoisted(() => ({ journal: vi.fn(), undo: vi.fn(), startup: vi.fn() }));
vi.mock("@/api/microvacConfig", () => ({
  microvacConfigApi: { journal: mocks.journal, undo: mocks.undo, startup: mocks.startup },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = {
  scope: "instance" as const,
  actor: { type: "user" as const, id: "admin" },
  origin: "direct" as const,
  confirmationId: null,
  undoOf: null,
  at: "2026-12-02T10:00:00.000Z",
};
const changes: MicrovacConfigChange[] = [
  { ...base, number: 2, key: "plugins.p.config.token", before: null, after: null, secretChange: "set", undoable: false },
  { ...base, number: 1, key: "instance.experimental.enableAgentChat", before: false, after: true, undoable: true },
];

let root: Root | undefined;
let container: HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.journal.mockResolvedValue(changes);
  mocks.startup.mockResolvedValue({ change: null });
  mocks.undo.mockResolvedValue({ status: "applied", changes: [], key: {} });
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

describe("ConfigJournalTab", () => {
  it("lists changes, hides secret values and undoes an undoable one", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    root = createRoot(container);
    act(() => root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(ConfigJournalTab))));
    await vi.waitFor(() => expect(container.textContent).toContain("instance.experimental.enableAgentChat"));
    expect(container.textContent).toContain("false → true");
    expect(container.textContent).toContain("Secret set");
    const buttons = [...container.querySelectorAll("button")].filter((button) => button.textContent === "Undo");
    expect(buttons).toHaveLength(1);
    await act(async () => buttons[0]!.click());
    await vi.waitFor(() => expect(mocks.undo).toHaveBeenCalledWith(1));
  });
});
