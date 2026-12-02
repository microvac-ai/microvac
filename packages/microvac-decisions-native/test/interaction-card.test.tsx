// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnswerFirstInteractionCard } from "../src/client.js";

function variant(status: string, presentationVariant?: "default" | "coordinator-decision") {
  const html = renderToStaticMarkup(
    createElement(AnswerFirstInteractionCard, { interaction: { id: "i1", kind: "ask_user_questions", status }, presentationVariant }),
  );
  return /data-variant="([^"]+)"/.exec(html)?.[1];
}

describe("answer-first interaction card", () => {
  it("shows a pending decision answer-first, like the Decisions page", () => {
    expect(variant("pending")).toBe("coordinator-decision");
  });

  it("leaves an answered card as upstream draws it", () => {
    expect(variant("answered")).toBe("default");
    expect(variant("answered", "coordinator-decision")).toBe("coordinator-decision");
  });
});
