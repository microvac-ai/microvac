import { describe, expect, it } from "vitest";
import * as client from "../src/client.js";
import { ArchifyPage } from "../src/page.js";

describe("client face", () => {
  it("provides the Archify page and its sidebar entry to the archify slot", () => {
    const provided: Array<[string, Record<string, unknown>]> = [];
    client.apply({ pages: { provide: (slot, occupant) => (provided.push([slot, occupant]), () => undefined) } });
    expect(client.inject).toEqual(["pages"]);
    expect(provided).toHaveLength(1);
    const [slot, occupant] = provided[0]!;
    expect(slot).toBe("archify");
    expect(occupant.id).toBe("@microvac/plugin-archify");
    expect(occupant.component).toBe(ArchifyPage);
    const navigation = occupant.navigation as { label: () => string; to: string };
    expect(navigation.to).toBe("/archify");
    expect(navigation.label()).toBe("Archify");
  });
});
