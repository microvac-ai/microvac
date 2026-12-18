import { readFileSync } from "node:fs";
import vm from "node:vm";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { describe, expect, it } from "vitest";
import { buildClientPlugin } from "../../../scripts/microvac/build-client-plugin.mjs";
import { apply, SECRET_DETAIL_SLOT, SecretDetailOccupant } from "../src/client.js";
import { SecretRequestCardBody } from "../src/SecretRequestCard.js";
import { registeredKinds } from "./fake-ui.js";

const packageDir = new URL("..", import.meta.url).pathname;

describe("secret-requests client face", () => {
  it("registers its card renderer and its Secrets page section, and disposes both cleanly", () => {
    const disposers: (() => void)[] = [];
    const occupants: unknown[][] = [];
    const slots = {
      register(options: { name: string; id: string }, component: unknown) {
        const row = [options.name, options.id, component];
        occupants.push(row);
        return () => void occupants.splice(occupants.indexOf(row), 1);
      },
    };
    apply({ slots, effect: (execute: () => () => void) => disposers.push(execute()) });
    expect(registeredKinds).toEqual([["request_secret", SecretRequestCardBody]]);
    expect(occupants).toEqual([[SECRET_DETAIL_SLOT, "@microvac/plugin-secret-requests/client", SecretDetailOccupant]]);
    disposers.forEach((dispose) => dispose());
    expect(registeredKinds).toEqual([]);
    expect(occupants).toEqual([]);
  });

  it("is the build of src/client.tsx (run `pnpm --filter @microvac/plugin-secret-requests build:client`)", async () => {
    const { code } = await buildClientPlugin({ packageDir, write: false });
    expect(readFileSync(new URL("../lib/client.js", import.meta.url), "utf8")).toBe(code);
  });

  it("needs Microvac UI 1.11 and only the page's shared modules", () => {
    const built = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
    const rows: { id: string; factory(require: (id: string) => unknown): { inject: string[] } }[] = [];
    vm.runInNewContext(built, { window: { __ModuleLoader__: { load: (row: (typeof rows)[number]) => void rows.push(row) } } });
    let range: unknown;
    const required = new Set<string>();
    const shared: Record<string, unknown> = {
      "@microvac/ui": {
        requireVersion: (wanted: string) => void (range = wanted),
        cards: { registerKind: () => () => {} },
        api: { get: () => Promise.resolve([]), post: () => Promise.resolve({}) },
        queryKeys: { agents: { list: () => [] } },
        useQuery: () => ({ data: undefined, error: null, isLoading: false }),
        useQueryClient: () => ({ invalidateQueries: () => Promise.resolve() }),
        useMutation: () => ({ mutate: () => {}, data: undefined, error: null, isPending: false }),
        invalidateInteractionRecordViews: () => {},
        Button: "button",
        Input: "input",
        Checkbox: "input",
        MarkdownBody: "div",
        i18n: { register: () => (key: string) => key, useTranslation: () => ({ t: (key: string) => key, language: "en" }) },
      },
      react: React,
      "react/jsx-runtime": jsxRuntime,
    };
    const face = rows[0]!.factory((id) => {
      required.add(id);
      if (id in shared) return shared[id];
      throw new Error(`unexpected require ${id}`);
    });
    expect(rows.map((row) => row.id)).toEqual(["@microvac/plugin-secret-requests"]);
    expect([...required].sort()).toEqual(["@microvac/ui", "react", "react/jsx-runtime"]);
    expect(range).toBe("^1.11.0");
    expect([...face.inject]).toEqual(["slots"]);
  });
});
