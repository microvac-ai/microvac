import { describe, expect, it } from "vitest";
import { loadClientFace, type Handler, type Policy } from "./load-client-face.js";

const context = { recent: "agent:recent", primary: "agent:primary" };

function install(policy?: Policy) {
  const face = loadClientFace();
  const handlers: Handler[] = [];
  const ref = { current: policy, get() { return this.current; } };
  face.apply({ hooks: { register: (_name, handler) => (handlers.push(handler), () => {}) } }, policy ? { policy: ref } : {});
  return { handlers, ref, run: (value: string, ctx = context) => handlers.reduce((v, h) => h(v, ctx), value) };
}

describe("issue-defaults client face", () => {
  it("registers itself once with the page module loader, and requires nothing", () => {
    const face = loadClientFace();
    expect(face.ids).toEqual(["@microvac/plugin-issue-defaults"]);
    expect(face.required).toEqual([]);
  });

  it("injects the UI hook points and declares no Config of its own", () => {
    const face = loadClientFace();
    expect(face.inject).toEqual(["hooks"]);
    expect(face.Config).toBeUndefined();
  });

  it("starts a new issue unassigned under the default policy, whatever Paperclip picked", () => {
    expect(install("unassigned").run("agent:recent")).toBe("");
    expect(install().run("agent:recent")).toBe("");
  });

  it("keeps Paperclip's pick, the last used assignee, under last-used", () => {
    expect(install("last-used").run("agent:recent")).toBe("agent:recent");
    expect(install("last-used").run("agent:primary", { recent: "", primary: "agent:primary" })).toBe("agent:primary");
  });

  it("picks the primary agent under primary-agent, even when another was used last", () => {
    expect(install("primary-agent").run("agent:recent")).toBe("agent:primary");
    expect(install("primary-agent").run("agent:recent", { recent: "agent:recent", primary: "" })).toBe("");
  });

  it("reads the synced policy each time a dialog opens", () => {
    const { handlers, ref, run } = install("unassigned");
    expect(handlers).toHaveLength(1);
    expect(run("agent:recent")).toBe("");
    ref.current = "last-used";
    expect(run("agent:recent")).toBe("agent:recent");
  });
});
