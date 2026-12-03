import { describe, expect, it } from "vitest";
import { classifyTrust, ecosystemFromPackage, pluginDisplayName, trustNeedsConsent, MICROVAC_TRUST_LEVELS } from "./trust.js";

describe("classifyTrust", () => {
  it("ranks shipped plugins as internal whatever their scope", () => {
    expect(classifyTrust({ packageName: "@microvac/plugin-issue-defaults", ecosystem: "microvac", internal: true })).toBe("internal");
    expect(classifyTrust({ packageName: "cordis:microvac/push-notifications", ecosystem: "custom", internal: true })).toBe("internal");
  });

  it("requires the @microvac scope and Microvac provenance for official Microvac", () => {
    expect(classifyTrust({ packageName: "@microvac/plugin-x", ecosystem: "microvac", microvacProvenance: true })).toBe("official-microvac");
    expect(classifyTrust({ packageName: "@microvac/plugin-x", ecosystem: "microvac" })).toBe("community-microvac");
    expect(classifyTrust({ packageName: "microvac-plugin-x", ecosystem: "microvac", microvacProvenance: true })).toBe("community-microvac");
  });

  it("ranks the DSH and Paperclip scopes as official", () => {
    expect(classifyTrust({ packageName: "@deepseek-ai/dsh-tools", ecosystem: "dsh" })).toBe("official-dsh");
    expect(classifyTrust({ packageName: "@paperclipai/plugin-linear", ecosystem: "paperclip" })).toBe("official-paperclip");
  });

  it("falls back to the ecosystem community, then custom", () => {
    expect(classifyTrust({ packageName: "dsh-plugin-foo", ecosystem: "dsh" })).toBe("community-dsh");
    expect(classifyTrust({ packageName: "paperclip-plugin-foo", ecosystem: "paperclip" })).toBe("community-paperclip");
    expect(classifyTrust({ packageName: "left-pad", ecosystem: "custom" })).toBe("custom");
  });

  it("asks for consent on community and custom levels only", () => {
    expect(MICROVAC_TRUST_LEVELS.filter(trustNeedsConsent)).toEqual([
      "community-microvac",
      "community-dsh",
      "community-paperclip",
      "custom",
    ]);
  });
});

describe("ecosystemFromPackage", () => {
  it("reads keywords and the DSH manifest field", () => {
    expect(ecosystemFromPackage({ keywords: ["microvac-plugin", "dsh-plugin"] })).toBe("microvac");
    expect(ecosystemFromPackage({ keywords: ["dsh-plugin"] })).toBe("dsh");
    expect(ecosystemFromPackage({ dsh: { client: {} } })).toBe("dsh");
    expect(ecosystemFromPackage({ keywords: ["paperclip-adapter"] })).toBe("paperclip");
    expect(ecosystemFromPackage({ keywords: "nope" })).toBe("custom");
    expect(ecosystemFromPackage({})).toBe("custom");
  });
});

describe("pluginDisplayName", () => {
  it("turns package names into readable names", () => {
    expect(pluginDisplayName("@microvac/plugin-issue-defaults")).toBe("Issue defaults");
    expect(pluginDisplayName("cordis:microvac/push-notifications")).toBe("Push notifications");
    expect(pluginDisplayName("paperclip-plugin-mattermost")).toBe("Mattermost");
    expect(pluginDisplayName("@acme/cordis_ci.tools")).toBe("Cordis ci tools");
  });
});
