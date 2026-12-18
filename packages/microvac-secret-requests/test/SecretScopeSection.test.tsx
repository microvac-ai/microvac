// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fakeUi from "./fake-ui.js";

import { SecretDetailOccupant } from "../src/client.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement;

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

async function render(context: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(container);
  await act(async () => {
    root!.render(<QueryClientProvider client={client}><SecretDetailOccupant context={context as never} /></QueryClientProvider>);
  });
  await act(async () => {});
}

describe("secret scope section in the Secrets page slot", () => {
  it("shows the saved scope of the selected secret and saves a new one", async () => {
    vi.spyOn(fakeUi.api, "get").mockResolvedValue([
      { secretId: "secret-1", scope: "all", agentIds: [], envKey: "OPENAI_API_KEY" },
    ]);
    const put = vi.spyOn(fakeUi.api, "put").mockResolvedValue({ secretId: "secret-1", scope: "agents", agentIds: [], conflictAgentIds: [] });
    await render({ companyId: "company-1", secretId: "secret-1" });

    const section = await vi.waitFor(() => {
      const found = container.querySelector("[data-slot=secret-scope]");
      if (!found) throw new Error("scope section not rendered yet");
      return found;
    });
    expect(section?.textContent).toContain("Scope");
    expect(section?.textContent).toContain("All agents · OPENAI_API_KEY");
    expect(fakeUi.api.get).toHaveBeenCalledWith("/microvac/companies/company-1/secret-scopes");

    const radios = [...container.querySelectorAll<HTMLButtonElement>("[role=radio]")];
    expect(radios.map((radio) => radio.textContent)).toEqual(["All agents", "Chosen agents"]);
    await act(async () => radios[0]!.click());
    const save = [...container.querySelectorAll("button")].find((button) => button.textContent === "Save scope")!;
    await act(async () => save.click());
    expect(put).toHaveBeenCalledWith("/microvac/companies/company-1/secret-scopes/secret-1", { scope: { kind: "all" } });
  });

  it("renders nothing without a selected secret", async () => {
    const get = vi.spyOn(fakeUi.api, "get");
    await render({ companyId: "company-1" });
    expect(container.innerHTML).toBe("");
    expect(get).not.toHaveBeenCalled();
  });
});
