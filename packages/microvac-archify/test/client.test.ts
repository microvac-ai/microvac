import { describe, expect, it } from "vitest";
import * as client from "../src/client.js";
import { ArchifyPage } from "../src/page.js";
import { ProjectShortcut } from "../src/project-shortcut.js";

describe("client face", () => {
  it("provides the Archify page and its sidebar entry to the archify slot", () => {
    const provided: Array<[string, Record<string, unknown>]> = [];
    client.apply({
      pages: { provide: (slot, occupant) => (provided.push([slot, occupant]), () => undefined) },
      slots: { register: () => () => undefined },
      effect: (start) => start(),
    });
    expect(client.inject).toEqual(["pages", "slots"]);
    expect(provided).toHaveLength(1);
    const [slot, occupant] = provided[0]!;
    expect(slot).toBe("archify");
    expect(occupant.id).toBe("@microvac/plugin-archify");
    expect(occupant.component).toBe(ArchifyPage);
    const navigation = occupant.navigation as { label: () => string; to: string };
    expect(navigation.to).toBe("/archify");
    expect(navigation.label()).toBe("Archify");
  });

  it("puts the latest report shortcut in the project page's toolbar slot (MON-1803)", () => {
    const registered: Array<[{ name: string; id: string }, unknown]> = [];
    client.apply({
      pages: { provide: () => () => undefined },
      slots: { register: (options, component) => (registered.push([options, component]), () => undefined) },
      effect: (start) => start(),
    });
    expect(registered).toContainEqual([{ name: "paperclip.toolbarButton", id: "@microvac/plugin-archify" }, ProjectShortcut]);
  });
});
