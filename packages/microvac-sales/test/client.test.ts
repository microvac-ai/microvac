import { describe, expect, it } from "vitest";
import * as client from "../src/client.js";
import { SalesPage } from "../src/page.js";

describe("client face", () => {
  it("provides the Sales page and its sidebar entry to the sales slot", () => {
    const provided: Array<[string, Record<string, unknown>]> = [];
    client.apply({ pages: { provide: (slot, occupant) => (provided.push([slot, occupant]), () => undefined) } });
    expect(client.inject).toEqual(["pages"]);
    expect(provided).toHaveLength(1);
    const [slot, occupant] = provided[0]!;
    expect(slot).toBe("sales");
    expect(occupant.id).toBe("@microvac/plugin-sales");
    expect(occupant.component).toBe(SalesPage);
    const navigation = occupant.navigation as { label: () => string; to: string };
    expect(navigation.to).toBe("/sales");
    expect(navigation.label()).toBe("Sales");
  });
});
