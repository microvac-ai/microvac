import { Context } from "@deepseek-ai/cordis";
import { forgetTaskModeBasesForTests, resolveBaseMode } from "@paperclipai/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertTaskModeAvailable,
  CORE_TASK_MODE_LISTINGS,
  listTaskModes,
  TaskModeRegistry,
  taskModeDefinition,
  type TaskModeDefinition,
} from "./registry.js";

const grilling: TaskModeDefinition = { id: "wayfinder.grilling", label: "Grilling", baseMode: "ask", skill: "grill-with-docs" };

describe("TaskModeRegistry", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];
  afterEach(async () => {
    for (const fiber of fibers.splice(0).reverse()) await fiber.dispose();
    forgetTaskModeBasesForTests();
  });

  async function start(...definitions: TaskModeDefinition[]) {
    const root = new Context();
    fibers.push(await root.plugin(TaskModeRegistry));
    const fiber = await root.plugin({
      name: "test/modes",
      inject: ["taskModes"],
      apply(ctx: Context) {
        for (const definition of definitions) ctx.taskModes.register(definition);
      },
    });
    fibers.push(fiber);
    return { root, fiber };
  }

  it("lists only the core modes and refuses plugin modes without a kernel", async () => {
    expect(await listTaskModes("c1")).toEqual(CORE_TASK_MODE_LISTINGS);
    await expect(assertTaskModeAvailable("c1", "standard")).resolves.toBeUndefined();
    await expect(assertTaskModeAvailable("c1", "skill_test")).resolves.toBeUndefined();
    await expect(assertTaskModeAvailable("c1", undefined)).resolves.toBeUndefined();
    await expect(assertTaskModeAvailable("c1", "wayfinder.grilling")).rejects.toMatchObject({ status: 422 });
  });

  it("lists a registered plugin mode after the core ones and resolves its base", async () => {
    await start(grilling);
    const modes = await listTaskModes("c1");
    expect(modes.map((mode) => mode.id)).toEqual(["standard", "planning", "ask", "wayfinder.grilling"]);
    expect(modes.at(-1)).toMatchObject({ baseMode: "ask", skill: "grill-with-docs", pluginName: "test/modes" });
    expect(resolveBaseMode("wayfinder.grilling")).toBe("ask");
    expect(taskModeDefinition("wayfinder.grilling")).toBe(grilling);
    await expect(assertTaskModeAvailable("c1", "wayfinder.grilling")).resolves.toBeUndefined();
  });

  it("refuses a mode the plugin does not offer to the company", async () => {
    await start({ ...grilling, isAvailable: (companyId) => companyId === "c1" });
    await expect(assertTaskModeAvailable("c1", "wayfinder.grilling")).resolves.toBeUndefined();
    await expect(assertTaskModeAvailable("c2", "wayfinder.grilling")).rejects.toMatchObject({ status: 422 });
    expect((await listTaskModes("c2")).map((mode) => mode.id)).toEqual(["standard", "planning", "ask"]);
  });

  it("drops the mode when its plugin stops but keeps its base mode", async () => {
    const { fiber } = await start(grilling);
    await fiber.dispose();
    await expect(assertTaskModeAvailable("c1", "wayfinder.grilling")).rejects.toMatchObject({ status: 422 });
    expect(taskModeDefinition("wayfinder.grilling")).toBeNull();
    expect(resolveBaseMode("wayfinder.grilling")).toBe("ask");
  });

  it("refuses a second registration of the same id", async () => {
    await expect(start(grilling, grilling)).rejects.toThrow(/already registered/);
  });
});
