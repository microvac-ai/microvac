// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { PluginConfigNode } from "@paperclipai/shared";
import { PluginConfigForm } from "./PluginConfigForm";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const schema: PluginConfigNode = {
  type: "object",
  fields: [
    { key: "policy", node: { type: "choice", options: ["unassigned", "last-used"], default: "unassigned", description: "Default assignee." } },
    { key: "limit", node: { type: "number", min: 1, max: 10, default: 3 } },
    { key: "label", node: { type: "string", required: true } },
    { key: "verbose", node: { type: "boolean", default: false } },
    { key: "token", node: { type: "string", secret: true } },
    { key: "nested", node: { type: "object", fields: [{ key: "name", node: { type: "string" } }] } },
    { key: "tags", node: { type: "unsupported", schemaType: "array" } },
  ],
};

const roots: Root[] = [];
afterEach(() => {
  act(() => {
    for (const root of roots.splice(0)) root.unmount();
  });
  document.body.innerHTML = "";
});

function render(initial: Record<string, unknown>, secretsSet: string[] = []) {
  const state = { value: initial };
  function Harness() {
    const [value, setValue] = useState(initial);
    state.value = value;
    return createElement(PluginConfigForm, { idPrefix: "p", schema, value, secretsSet, onChange: setValue });
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(createElement(Harness)));
  return { container, state };
}

function setInput(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}

describe("PluginConfigForm", () => {
  it("renders one labelled control per field, with descriptions and defaults", () => {
    const { container } = render({ tags: ["a", "b"] });
    const labels = [...container.querySelectorAll("label")].map((label) => label.textContent);
    expect(labels).toEqual(expect.arrayContaining(["policy", "limit", "label", "verbose", "token", "name"]));
    expect(container.textContent).toContain("Default assignee.");
    expect(container.querySelector<HTMLInputElement>("#p-limit")!.placeholder).toBe("3");
    expect(container.querySelector<HTMLSelectElement>("#p-policy")!.value).toBe("");
    expect(container.querySelector("#p-policy option")!.textContent).toBe("Default (unassigned)");
    expect(container.querySelector<HTMLInputElement>("#p-label")!.required).toBe(true);
    expect(container.textContent).toContain('["a","b"]');
  });

  it("writes each control's value at its key, and removes the key when cleared", () => {
    const { container, state } = render({});
    // Options are keyed by index: a choice may be a number or a boolean.
    setInput(container.querySelector<HTMLSelectElement>("#p-policy")!, "1");
    setInput(container.querySelector<HTMLInputElement>("#p-limit")!, "7");
    setInput(container.querySelector<HTMLInputElement>("#p-nested-name")!, "n");
    act(() => container.querySelector<HTMLButtonElement>("#p-verbose")!.click());
    expect(state.value).toEqual({ policy: "last-used", limit: 7, nested: { name: "n" }, verbose: true });

    setInput(container.querySelector<HTMLInputElement>("#p-limit")!, "");
    setInput(container.querySelector<HTMLSelectElement>("#p-policy")!, "");
    expect(state.value).toEqual({ nested: { name: "n" }, verbose: true });
  });

  it("never shows a secret, and says when one is configured", () => {
    const { container, state } = render({}, ["token"]);
    const token = container.querySelector<HTMLInputElement>("#p-token")!;
    expect(token.type).toBe("password");
    expect(token.value).toBe("");
    expect(token.placeholder).toBe("Configured — leave empty to keep it");
    setInput(token, "new-secret");
    expect(state.value).toEqual({ token: "new-secret" });
  });
});
