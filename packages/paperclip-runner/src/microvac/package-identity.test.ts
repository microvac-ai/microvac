import { expect, it } from "vitest";
import { isServerPackageName } from "./package-identity.js";

it("identifies the server by its upstream or its published Microvac name only", () => {
  expect(isServerPackageName("@paperclipai/server")).toBe(true);
  expect(isServerPackageName("@microvac/server")).toBe(true);
  for (const name of ["@microvac/cli", "@paperclipai/paperclip-runner", "server", "@other/server", undefined, null, 1]) {
    expect(isServerPackageName(name)).toBe(false);
  }
});
