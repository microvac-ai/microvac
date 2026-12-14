import { describe, expect, it } from "vitest";
import * as client from "../src/client.js";
import { FloorplanPage } from "../src/page.js";

describe("client face", () => {
  it("provides the Floorplan page and its sidebar entry to the floorplan slot", () => {
    const provided: Array<[string, Record<string, unknown>]> = [];
    client.apply({ pages: { provide: (slot, occupant) => (provided.push([slot, occupant]), () => undefined) } });
    expect(client.inject).toEqual(["pages"]);
    expect(provided).toHaveLength(1);
    const [slot, occupant] = provided[0]!;
    expect(slot).toBe("floorplan");
    expect(occupant.id).toBe("@microvac/plugin-floorplan");
    expect(occupant.component).toBe(FloorplanPage);
    const navigation = occupant.navigation as { label: () => string; to: string };
    expect(navigation.to).toBe("/floorplan");
    expect(navigation.label()).toBe("Floorplan");
  });
});
