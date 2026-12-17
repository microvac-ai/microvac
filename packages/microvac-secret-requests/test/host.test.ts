import { describe, expect, it } from "vitest";
import * as plugin from "../src/index.js";

describe("host face", () => {
  it("injects the server's hooks and secret-request port", () => {
    expect(plugin.inject).toEqual(["hooks", "microvacPorts"]);
  });

  it("opens the port and registers the hook while it runs", () => {
    const events: string[] = [];
    let registeredHandler: ((value: unknown, context: unknown) => unknown) | null = null;
    const applyScopeEnv = async (value: unknown) => value;
    plugin.apply({
      microvacPorts: {
        open: (name: string) => {
          events.push(`open:${name}`);
          return { applyScopeEnv };
        },
      },
      hooks: {
        register: (name: string, handler: (value: unknown, context: unknown) => unknown) => {
          events.push(`register:${name}`);
          registeredHandler = handler;
        },
      },
    } as never);
    expect(events).toEqual(["open:secretRequestPort", "register:agent.run.secretScopeEnv"]);
    expect(registeredHandler).toBeTypeOf("function");
  });

  it("delegates the hook call to the opened port", async () => {
    let received: [unknown, unknown] | null = null;
    let registeredHandler: ((value: unknown, context: unknown) => unknown) | null = null;
    plugin.apply({
      microvacPorts: {
        open: () => ({
          applyScopeEnv: (value: unknown, context: unknown) => {
            received = [value, context];
            return Promise.resolve({ env: { FOO: "bar" } });
          },
        }),
      },
      hooks: {
        register: (_name: string, handler: (value: unknown, context: unknown) => unknown) => {
          registeredHandler = handler;
        },
      },
    } as never);
    const result = await registeredHandler!({}, { companyId: "c1", agentId: "a1", lowTrust: false });
    expect(received).toEqual([{}, { companyId: "c1", agentId: "a1", lowTrust: false }]);
    expect(result).toEqual({ env: { FOO: "bar" } });
  });
});
