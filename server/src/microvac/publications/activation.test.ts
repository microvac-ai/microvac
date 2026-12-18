import { describe, expect, it } from "vitest";
import { activatePublications, publicationsActive } from "./port.js";

describe("publications plugin lifecycle", () => {
  it("keeps the latest activation active when an older context is disposed", () => {
    const disposeOld = activatePublications();
    const disposeCurrent = activatePublications();
    try {
      disposeOld();
      expect(publicationsActive()).toBe(true);
    } finally {
      disposeCurrent();
    }
    expect(publicationsActive()).toBe(false);
  });
});
