import { describe, expect, it } from "vitest";

describe("structuredClone monitor input compatibility", () => {
  it("evaluates an own enumerable getter once with its original receiver", () => {
    let reads = 0;
    const monitor = { value: "ordinary", get serviceName() { reads++; return this.value; } };
    expect(structuredClone(monitor)).toEqual({ value: "ordinary", serviceName: "ordinary" });
    expect(reads).toBe(1);
  });

  it("drops inherited and non-enumerable fields", () => {
    const monitor = Object.assign(Object.create({ nextCheckAt: "inherited" }), { notes: "check" });
    Object.defineProperty(monitor, "serviceName", { value: "hidden", enumerable: false });
    const copy = structuredClone(monitor);
    expect(copy).toEqual({ notes: "check" });
    expect(copy.nextCheckAt).toBeUndefined();
    expect(copy.serviceName).toBeUndefined();
  });

  it("rejects functions and proxies rather than preserving the input", () => {
    expect(() => structuredClone({ notes: "check", extra: () => {} })).toThrow();
    expect(() => structuredClone(new Proxy({ notes: "check" }, {}))).toThrow();
  });
});
