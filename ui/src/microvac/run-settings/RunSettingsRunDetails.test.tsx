// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RunSettingsRunDetails } from "./RunSettingsRunDetails";

describe("RunSettingsRunDetails", () => {
  it("shows the model and effort the run received", () => {
    const html = renderToStaticMarkup(
      <RunSettingsRunDetails context={{ paperclipRunSettings: { model: "openai/gpt-6", effort: "xhigh", effortKey: "reasoningEffort" } }} />,
    );
    expect(html).toContain("Run settings");
    expect(html).toContain("Model openai/gpt-6 · effort xhigh");
  });

  it("names the agent default when only the effort was set", () => {
    expect(renderToStaticMarkup(<RunSettingsRunDetails context={{ paperclipRunSettings: { model: null, effort: "low" } }} />))
      .toContain("Agent default model · effort low");
  });

  it("renders nothing for runs without a record", () => {
    expect(renderToStaticMarkup(<RunSettingsRunDetails context={null} />)).toBe("");
    expect(renderToStaticMarkup(<RunSettingsRunDetails context={{ paperclipRunSettings: { model: null, effort: null } }} />)).toBe("");
  });
});
