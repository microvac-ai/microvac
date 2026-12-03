import { describe, expect, it } from "vitest";
import z from "@deepseek-ai/schemastery";
import { describeConfigSchema, mergeSecrets, redactSecrets } from "./config-form.js";

describe("describeConfigSchema", () => {
  it("describes object fields, scalars, choices and their metadata", () => {
    const schema = z.object({
      policy: z.union(["unassigned", "last-used"]).default("unassigned").description("Default assignee."),
      limit: z.number().min(1).max(10).step(1).default(3),
      label: z.string().required(),
      verbose: z.boolean(),
      ratio: z.natural(),
    });
    expect(describeConfigSchema(schema)).toEqual({
      type: "object",
      fields: [
        {
          key: "policy",
          node: { type: "choice", options: ["unassigned", "last-used"], default: "unassigned", description: "Default assignee." },
        },
        { key: "limit", node: { type: "number", min: 1, max: 10, step: 1, default: 3 } },
        { key: "label", node: { type: "string", required: true } },
        { key: "verbose", node: { type: "boolean" } },
        { key: "ratio", node: { type: "number", min: 0, step: 1 } },
      ],
    });
  });

  it("flattens intersections of objects, skips hidden fields and marks secrets", () => {
    const schema = z.intersect([
      z.object({ token: z.string().role("secret"), internal: z.string().hidden() }),
      z.object({ nested: z.object({ key: z.string().role("secret") }) }),
    ]);
    expect(describeConfigSchema(schema)).toEqual({
      type: "object",
      fields: [
        { key: "token", node: { type: "string", secret: true } },
        {
          key: "nested",
          node: { type: "object", fields: [{ key: "key", node: { type: "string", secret: true } }] },
        },
      ],
    });
  });

  it("reports what the form cannot edit instead of guessing", () => {
    const schema = z.object({ tags: z.array(z.string()), mixed: z.union([z.const("a"), z.number()]) });
    expect(describeConfigSchema(schema)).toEqual({
      type: "object",
      fields: [
        { key: "tags", node: { type: "unsupported", schemaType: "array", default: [] } },
        { key: "mixed", node: { type: "unsupported", schemaType: "union" } },
      ],
    });
  });

  it("returns null for a schema that is not a schemastery schema", () => {
    expect(describeConfigSchema(undefined)).toBeNull();
    expect(describeConfigSchema({ "~standard": { validate: () => ({ value: 1 }) } })).toBeNull();
  });

  it("uses the default locale of a localized description", () => {
    const schema = z.string().description({ "": "Plain", fr: "Simple" } as never);
    expect(describeConfigSchema(schema)).toEqual({ type: "string", description: "Plain" });
  });
});

describe("secrets", () => {
  const form = describeConfigSchema(
    z.object({ token: z.string().role("secret"), name: z.string(), nested: z.object({ key: z.string().role("secret") }) }),
  )!;

  it("removes secret values and lists the paths that hold one", () => {
    expect(redactSecrets(form, { token: "t0k", name: "n", nested: { key: "k" } })).toEqual({
      config: { name: "n", nested: {} },
      secretsSet: ["token", "nested.key"],
    });
    expect(redactSecrets(form, { name: "n", token: "" })).toEqual({ config: { name: "n" }, secretsSet: [] });
  });

  it("keeps a configured secret the update leaves out, and takes the one it sends", () => {
    const previous = { token: "old", name: "n", nested: { key: "k" } };
    expect(mergeSecrets(form, previous, { name: "m", nested: {} })).toEqual({ name: "m", token: "old", nested: { key: "k" } });
    expect(mergeSecrets(form, previous, { name: "m", token: "new", nested: { key: "k2" } })).toEqual({
      name: "m",
      token: "new",
      nested: { key: "k2" },
    });
  });
});
