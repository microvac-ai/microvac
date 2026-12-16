// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import * as client from "../src/client.js";

describe("Archify license information", () => {
  it("is available in Archify settings only, with the original notice and link", () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const registered: Array<[{ name: string; id: string }, (props: never) => unknown]> = [];
    client.apply({
      pages: { provide: () => () => undefined },
      slots: { register: (options, component) => (registered.push([options, component]), () => undefined) },
      effect: (start) => start(),
    });
    const occupant = registered.find(([options]) => options.name === "microvac.plugin-settings")?.[1];
    expect(occupant).toBeDefined();
    const Settings = occupant as unknown as React.ComponentType<{ context: { pluginName: string } }>;
    act(() => root.render(<Settings context={{ pluginName: "another-plugin" }} />));
    expect(container.textContent).toBe("");
    act(() => root.render(<Settings context={{ pluginName: client.name }} />));
    expect(container.textContent).toContain("Apache-2.0");
    expect(container.textContent).toContain("MIT");
    expect(container.querySelector("a")?.getAttribute("href")).toBe("https://github.com/microvac-ai/microvac/blob/rc/server/doc/archify-distribution/README.md");
    act(() => root.unmount());
  });
});
