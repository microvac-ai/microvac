import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { StatusIcon } from "./StatusIcon";
import { taskStatusIconProps } from "@/lib/task-status-presentation";

describe("task execution status glyph", () => {
  it("renders a clock for a scheduled check and a spinner only for an active run", () => {
    const task = { status: "in_progress", executionRunId: null, monitorNextCheckAt: "2026-12-12T15:15:00Z", monitorStatus: "scheduled" };
    const waiting = renderToStaticMarkup(<StatusIcon {...taskStatusIconProps(task)} />);
    expect(waiting).toContain("lucide-clock");
    expect(waiting).not.toContain("animate-spin");
    const running = renderToStaticMarkup(<StatusIcon {...taskStatusIconProps({ ...task, executionRunId: "run" })} />);
    expect(running).toContain("animate-spin");
    expect(running).not.toContain("lucide-clock");
    const idle = renderToStaticMarkup(<StatusIcon {...taskStatusIconProps({ ...task, monitorNextCheckAt: null })} />);
    expect(idle).not.toContain("animate-spin");
  });
});
