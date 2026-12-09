import { describe, expect, it } from "vitest";
import { loadClientFace, type Handler, type Policy, type Status } from "./load-client-face.js";

const context = { recent: "agent:recent", primary: "agent:primary" };

function install(policy?: Policy, status?: Status) {
  const face = loadClientFace();
  const handlers: Record<string, Handler[]> = {};
  const policyRef = { current: policy, get() { return this.current; } };
  const statusRef = { current: status, get() { return this.current; } };
  const config: Record<string, unknown> = {};
  if (policy) config.policy = policyRef;
  if (status) config.status = statusRef;
  face.apply({ hooks: { register: (name, handler) => ((handlers[name] ??= []).push(handler), () => {}) } }, config);
  return {
    handlers,
    policyRef,
    statusRef,
    run: (name: string, value: string, ctx = context) => (handlers[name] ?? []).reduce((v, h) => h(v, ctx), value),
  };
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
    expect(install("unassigned").run("issue/default-assignee", "agent:recent")).toBe("");
    expect(install().run("issue/default-assignee", "agent:recent")).toBe("");
  });

  it("keeps Paperclip's pick, the last used assignee, under last-used", () => {
    expect(install("last-used").run("issue/default-assignee", "agent:recent")).toBe("agent:recent");
    expect(install("last-used").run("issue/default-assignee", "agent:primary", { recent: "", primary: "agent:primary" })).toBe(
      "agent:primary",
    );
  });

  it("picks the primary agent under primary-agent, even when another was used last", () => {
    expect(install("primary-agent").run("issue/default-assignee", "agent:recent")).toBe("agent:primary");
    expect(
      install("primary-agent").run("issue/default-assignee", "agent:recent", { recent: "agent:recent", primary: "" }),
    ).toBe("");
  });

  it("reads the synced policy each time a dialog opens", () => {
    const { handlers, policyRef, run } = install("unassigned");
    expect(handlers["issue/default-assignee"]).toHaveLength(1);
    expect(run("issue/default-assignee", "agent:recent")).toBe("");
    policyRef.current = "last-used";
    expect(run("issue/default-assignee", "agent:recent")).toBe("agent:recent");
  });

  it("starts a new issue as todo under the default status", () => {
    expect(install().run("issue/default-status", "todo")).toBe("todo");
    expect(install("unassigned", "todo").run("issue/default-status", "todo")).toBe("todo");
  });

  it("follows the status setting when changed to backlog", () => {
    expect(install("unassigned", "backlog").run("issue/default-status", "todo")).toBe("backlog");
  });

  it("reads the synced status each time a dialog opens", () => {
    const { statusRef, run } = install("unassigned", "todo");
    expect(run("issue/default-status", "todo")).toBe("todo");
    statusRef.current = "backlog";
    expect(run("issue/default-status", "todo")).toBe("backlog");
  });
});
