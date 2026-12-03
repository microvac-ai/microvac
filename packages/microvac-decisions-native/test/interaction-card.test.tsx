// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnswerFirstInteractionCard } from "../src/client.js";
import { installTextLayout } from "./layout.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function variant(status: string, presentationVariant?: "default" | "coordinator-decision") {
  const html = renderToStaticMarkup(
    createElement(AnswerFirstInteractionCard, { interaction: { id: "i1", kind: "ask_user_questions", status }, presentationVariant }),
  );
  return /<div data-variant="([^"]+)"/.exec(html)?.[1];
}

describe("answer-first interaction card", () => {
  it("shows a pending decision answer-first, like the Decisions page", () => {
    expect(variant("pending")).toBe("coordinator-decision");
  });

  it("leaves an answered card as upstream draws it", () => {
    expect(variant("answered")).toBe("default");
    expect(variant("answered", "coordinator-decision")).toBe("coordinator-decision");
  });

  it("draws a plugin card through the card body registry, not the upstream card", () => {
    const html = renderToStaticMarkup(
      createElement(AnswerFirstInteractionCard, { interaction: { id: "c1", kind: "plugin_card", status: "pending", title: "Pick a plan" } }),
    );
    expect(html).toBe('<div data-plugin-card="c1">Pick a plan</div>');
  });

  it("folds a long question in the issue thread too, keeping the answer buttons right under it", async () => {
    const restoreLayout = installTextLayout();
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    try {
      const interaction = { id: "i1", kind: "request_confirmation", status: "pending", prompt: "Texte complet du post LinkedIn. ".repeat(30) };
      await act(async () => root.render(createElement(AnswerFirstInteractionCard, { interaction })));
      const note = container.querySelector<HTMLElement>("[data-decision-note]")!;
      expect(note.getAttribute("data-microvac-fold")).toBe("overflow");
      expect(note.nextElementSibling?.textContent).toBe("Show more");
      expect(note.nextElementSibling?.nextElementSibling?.textContent).toBe("Confirm");
    } finally {
      act(() => root.unmount());
      container.remove();
      restoreLayout();
    }
  });
});
