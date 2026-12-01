import { describe, expect, it } from "vitest";
import { rebrandSource } from "./rebrand-source";

const brand = "Microvac";

function rebrand(code: string, fileName = "Example.tsx") {
  return rebrandSource(code, fileName, brand);
}

describe("rebrandSource", () => {
  it("replaces the product name in string literals", () => {
    expect(rebrand(`const title = "Welcome to Paperclip";`)).toBe(`const title = "Welcome to Microvac";`);
    expect(rebrand(`const title = 'Paperclip.';`)).toBe(`const title = 'Microvac.';`);
  });

  it("replaces the product name in the fixed parts of template literals", () => {
    expect(rebrand("const a = `Paperclip ${name} uses Paperclip`;")).toBe(
      "const a = `Microvac ${name} uses Microvac`;",
    );
    expect(rebrand("const b = `Open Paperclip`;")).toBe("const b = `Open Microvac`;");
  });

  it("replaces the product name in JSX text and JSX attribute strings", () => {
    expect(rebrand(`const el = <p title="About Paperclip">Paperclip is ready</p>;`)).toBe(
      `const el = <p title="About Microvac">Microvac is ready</p>;`,
    );
  });

  it("keeps identifiers, imports, object keys and comments", () => {
    const code = [
      `import { PaperclipLogo } from "@paperclipai/ui";`,
      `import Paperclip from "./Paperclip";`,
      `// Paperclip comment`,
      `/* Paperclip block */`,
      `const map = { "Paperclip": 1, Paperclip: 2 };`,
      `type Name = "Paperclip";`,
      `export { Paperclip };`,
    ].join("\n");
    expect(rebrand(code)).toBe(code);
  });

  it("keeps URLs, paths and lowercase or compound words", () => {
    const code = [
      `const a = "https://paperclip.ing/docs";`,
      `const b = "https://github.com/Paperclip/repo";`,
      `const c = "paperclip and PAPERCLIP_API_URL";`,
      `const d = "PaperclipAI and @Paperclip";`,
    ].join("\n");
    expect(rebrand(code)).toBe(code);
  });

  it("keeps string literals compared with runtime values", () => {
    const code = [
      `const keep = label !== "Paperclip" ? label : null;`,
      `const same = "Paperclip" === label;`,
      `switch (label) { case "Paperclip": break; }`,
    ].join("\n");
    expect(rebrand(code)).toBe(code);
  });

  it("keeps offsets right after non-ASCII text", () => {
    expect(rebrand(`const a = "Paperclip couldn’t start — 🚀"; const b = "Paperclip";`)).toBe(
      `const a = "Microvac couldn’t start — 🚀"; const b = "Microvac";`,
    );
  });

  it("leaves a module it cannot parse unchanged", () => {
    const code = `const a = "Paperclip" +;`;
    expect(rebrand(code)).toBe(code);
  });

  it("returns the input unchanged when nothing matches", () => {
    const code = `const a = "nothing to see";`;
    expect(rebrand(code)).toBe(code);
  });

  it("uses the brand that is passed in", () => {
    expect(rebrandSource(`const a = "Paperclip";`, "a.ts", "Acme")).toBe(`const a = "Acme";`);
  });
});
