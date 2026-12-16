import { describe, expect, it, vi } from "vitest";
import { checkRunSettings, isAllowed } from "../src/allowlist.js";
import * as host from "../src/index.js";

const allowlist = [
  { model: "claude-sonnet-5", effort: "low" },
  { model: "claude-sonnet-5", effort: "high" },
  { model: "claude-opus-5-5", effort: null },
];

describe("isAllowed", () => {
  it("matches model and effort; an entry without effort accepts any", () => {
    expect(isAllowed({ model: "claude-sonnet-5", effort: "low" }, allowlist)).toBe(true);
    expect(isAllowed({ model: "claude-sonnet-5", effort: "medium" }, allowlist)).toBe(false);
    expect(isAllowed({ model: "claude-opus-5-5", effort: "max" }, allowlist)).toBe(true);
    expect(isAllowed({ model: "gpt-6", effort: null }, allowlist)).toBe(false);
  });

  it("accepts an effort alone when an entry uses it", () => {
    expect(isAllowed({ model: null, effort: "high" }, allowlist)).toBe(true);
    expect(isAllowed({ model: null, effort: "xhigh" }, allowlist)).toBe(false);
  });
});

describe("isAllowed with entries reserved to some agents", () => {
  const reserved = [
    { model: "claude-sonnet-5", effort: "medium" },
    { model: "gpt-6-luna", effort: "medium", agentIds: ["takumi"] },
  ];

  it("counts a reserved entry only for a task assigned to one of its agents", () => {
    expect(isAllowed({ model: "gpt-6-luna", effort: "medium" }, reserved, "takumi")).toBe(true);
    expect(isAllowed({ model: "gpt-6-luna", effort: "medium" }, reserved, "sakura")).toBe(false);
    expect(isAllowed({ model: "gpt-6-luna", effort: "medium" }, reserved, null)).toBe(false);
    expect(isAllowed({ model: "claude-sonnet-5", effort: "medium" }, reserved, null)).toBe(true);
  });

  it("rejects with the entries the assignee may use and says why", async () => {
    const verdict = await checkRunSettings(
      { status: "allowed" },
      { companyId: "c1", assigneeAgentId: "sakura", runSettings: { model: "gpt-6-luna", effort: "medium" } },
      async () => ({ enabled: true, allowlist: reserved }),
    );
    expect(verdict).toMatchObject({ status: "rejected", allowed: [{ model: "claude-sonnet-5", effort: "medium" }] });
    expect(verdict.status === "rejected" && verdict.message).toContain("reserved to other agents");
  });
});

describe("checkRunSettings", () => {
  const context = { companyId: "c1", runSettings: { model: "gpt-6", effort: null } };

  it("rejects with the allowed list for an enabled company", async () => {
    const verdict = await checkRunSettings({ status: "allowed" }, context, async () => ({ enabled: true, allowlist }));
    expect(verdict).toMatchObject({ status: "rejected", allowed: allowlist });
    expect(verdict.status === "rejected" && verdict.message).toContain("claude-sonnet-5 · low");
  });

  it("does not limit companies with routing off or no allowlist", async () => {
    expect(await checkRunSettings({ status: "allowed" }, context, async () => ({ enabled: false, allowlist }))).toEqual({ status: "allowed" });
    expect(await checkRunSettings({ status: "allowed" }, context, async () => ({ enabled: true }))).toEqual({ status: "allowed" });
  });
});

describe("host face", () => {
  function hostPort() {
    let attach: (() => void) | null = null;
    const unsubscribe = vi.fn();
    const detach = vi.fn();
    const port = {
      subscribe: vi.fn(() => unsubscribe),
      settings: vi.fn(),
      whenAttached: vi.fn((start: () => void) => {
        attach = start;
        return detach;
      }),
    };
    return { port, unsubscribe, detach, attach: () => attach?.() };
  }

  it("registers the allowlist hook and starts the router once the database is attached", () => {
    vi.useFakeTimers();
    try {
      const register = vi.fn();
      const effect = vi.fn();
      const { port, unsubscribe, detach, attach } = hostPort();
      host.apply({ hooks: { register }, microvacPorts: { open: () => port as never }, effect }, { sweepMinutes: 10 });
      expect(register).toHaveBeenCalledWith("issue.runSettings.check", expect.any(Function));
      expect(register).toHaveBeenCalledWith("issue.assignment.check", expect.any(Function));
      expect(register).toHaveBeenCalledWith("issue.wakePrompt.sections", expect.any(Function));
      const stop = effect.mock.calls[0]![0]();
      expect(port.subscribe).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      attach();
      expect(port.subscribe).toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(2);
      stop();
      expect(unsubscribe).toHaveBeenCalled();
      expect(detach).toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds a created task's wake on its routing once the router runs (MON-1664)", async () => {
    const register = vi.fn();
    const effect = vi.fn();
    const { port, attach } = hostPort();
    const settings = vi.fn(async () => ({ enabled: false }));
    host.apply({ hooks: { register }, microvacPorts: { open: () => ({ ...port, settings }) as never }, effect }, { sweepMinutes: 0 });
    const hold = register.mock.calls.find(([name]) => name === "issue.assignmentWake.before")![1];
    const context = { companyId: "c1", issueId: "t1", assigneeAgentId: "kaito", mutation: "create" };
    // Router not started yet: nothing to wait for.
    expect(await hold(null, context)).toBeNull();
    expect(settings).not.toHaveBeenCalled();
    const stop = effect.mock.calls[0]![0]();
    attach();
    expect(await hold(null, context)).toBeNull();
    expect(settings).toHaveBeenCalledWith("c1");
    stop();
  });

  it("starts no timer while the database is not attached", () => {
    vi.useFakeTimers();
    try {
      const effect = vi.fn();
      const { port, detach } = hostPort();
      host.apply({ hooks: { register: vi.fn() }, microvacPorts: { open: () => port as never }, effect }, {});
      const stop = effect.mock.calls[0]![0]();
      expect(vi.getTimerCount()).toBe(0);
      stop();
      expect(detach).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("injects the port and the hook registry", () => {
    expect(host.inject).toEqual(["hooks", "microvacPorts"]);
    expect(host.name).toBe("@microvac/plugin-task-routing");
  });
});
