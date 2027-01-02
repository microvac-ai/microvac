import { globSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const srcDir = path.resolve(import.meta.dirname, "../..");

it("gives Tailwind files of the plugins to scan, because a glob that ends on a directory gives it none", () => {
  const [, pattern] = readFileSync(path.join(srcDir, "index.css"), "utf8").match(/@source "([^"]*packages\/microvac-[^"]*)"/)!;
  const files = globSync(pattern!, { cwd: srcDir }).filter((file) => statSync(path.join(srcDir, file)).isFile());
  expect(files.map((file) => path.basename(file))).toContain("SubjectStatus.tsx");
});
