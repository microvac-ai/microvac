// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnimatedPaperclipIcon } from "./AnimatedPaperclipIcon";

describe("loading mark", () => {
  it("renders the white Microvac constellation without a background", () => {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(<AnimatedPaperclipIcon />);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 512 512");
    expect(svg?.querySelectorAll("circle").length).toBeGreaterThanOrEqual(5);
    expect(svg?.querySelector("polyline")).not.toBeNull();
    expect(svg?.querySelector("rect")).toBeNull();
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
  });
});
