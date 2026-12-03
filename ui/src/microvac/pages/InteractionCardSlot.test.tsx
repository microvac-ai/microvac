// @vitest-environment jsdom
import { Context } from "@deepseek-ai/cordis";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markKernelSettled } from "../kernel/readiness";
import { InteractionCardSlot, type InteractionCardProps } from "./InteractionCardSlot";
import { PageRegistry } from "./registry";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/components/IssueThreadInteractionCard", () => ({
  IssueThreadInteractionCard: ({ interaction }: { interaction: { id: string } }) => <p>upstream card {interaction.id}</p>,
}));

let root: Root | undefined;
let container: HTMLElement;
let ctx: Context;
let fibers: { dispose(): unknown }[] = [];

beforeEach(async () => {
  container = document.body.appendChild(document.createElement("div"));
  ctx = new Context();
  fibers = [await ctx.plugin(PageRegistry)];
  markKernelSettled();
});

afterEach(async () => {
  act(() => root?.unmount());
  root = undefined;
  for (const fiber of fibers.reverse()) await act(async () => void (await fiber.dispose()));
  document.body.innerHTML = "";
});

const props = { interaction: { id: "q-1" }, onSubmitInteractionAnswers: vi.fn() } as unknown as InteractionCardProps;

function render() {
  act(() => {
    root = createRoot(container);
    root.render(<InteractionCardSlot {...props} />);
  });
}

describe("InteractionCardSlot", () => {
  it("shows the upstream card when no plugin provides one", () => {
    render();
    expect(container.textContent).toBe("upstream card q-1");
  });

  it("hands the upstream card's props to the occupant, and shows upstream again when it leaves", async () => {
    let received: unknown;
    const Card = (cardProps: InteractionCardProps) => {
      received = cardProps;
      return <p>plugin card</p>;
    };
    const fiber = await ctx.plugin({
      name: "card",
      inject: ["pages"],
      apply: (inner: Context) => void inner.pages.provide("interaction-card", { id: "card", component: Card }),
    });
    render();
    expect(container.textContent).toBe("plugin card");
    expect(received).toEqual(props);
    await act(async () => void (await fiber.dispose()));
    expect(container.textContent).toBe("upstream card q-1");
  });
});
