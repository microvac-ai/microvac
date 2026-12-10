// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

// The app's Link prefixes the company; the bare path is enough here.
vi.mock("@/lib/router", () => ({
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => <a href={to} {...props}>{children}</a>,
}));

import { BlockReasonBadge, BlockReasonPropertyRow, blockReasonDescription } from "./BlockReasonBadge";

const inherited = {
  id: "blocked_by_child",
  label: "Blocked by a subtask",
  priority: 30,
  detail: { issueId: "leaf-id", identifier: "BLK-9", title: "Leaf", reasonId: "agent_failed" },
};

describe("BlockReasonBadge", () => {
  it("shows the reason label and explains it in the title", () => {
    const html = renderToStaticMarkup(<BlockReasonBadge reason={{ id: "awaiting_human_answer", label: "x", priority: 10, detail: { text: "Which database?" } }} />);
    expect(html).toContain("Awaiting your answer");
    expect(html).toContain('data-block-reason="awaiting_human_answer"');
    expect(html).toContain('title="Awaiting your answer — Which database?"');
  });

  it("names the paused project and its resume date (ADR 0030)", () => {
    expect(blockReasonDescription({ id: "blocked_by_paused_project", label: "x", priority: 40, detail: {
      issueId: "b", identifier: "WEB-3", projectId: "p", projectName: "Website", resumeAt: "2027-06-01T12:00:00.000Z",
      text: "Blocked by project Website, paused until 2027-06-01",
    } })).toBe("Blocked by a paused project — WEB-3 · Website: Snooze · resumes Jun 1, 2027");
    expect(blockReasonDescription({ id: "blocked_by_paused_project", label: "x", priority: 40, detail: {
      projectId: "p", projectName: "Website", resumeAt: null,
    } })).toBe("Blocked by a paused project — Website: Paused");
  });

  it("keeps a plugin's own label for a reason Microvac does not know", () => {
    expect(renderToStaticMarkup(<BlockReasonBadge reason={{ id: "acme:waiting-ci", label: "Waiting for CI", priority: 50 }} />))
      .toContain("Waiting for CI");
  });

  it("renders nothing without a reason", () => {
    expect(renderToStaticMarkup(<BlockReasonBadge reason={null} />)).toBe("");
    expect(renderToStaticMarkup(<BlockReasonPropertyRow reason={undefined} />)).toBe("");
  });

  it("names the subtask where an inherited block sits", () => {
    expect(blockReasonDescription(inherited)).toBe("Blocked by a subtask — BLK-9: agent failed");
    const html = renderToStaticMarkup(<BlockReasonPropertyRow reason={inherited} />);
    expect(html).toContain("Waiting on");
    expect(html).toContain('href="/issues/BLK-9"');
  });

  it("drops the link when the reader cannot see the subtask", () => {
    const hidden = { ...inherited, detail: { reasonId: "agent_failed" } };
    expect(blockReasonDescription(hidden)).toBe("Blocked by a subtask — agent failed");
    expect(renderToStaticMarkup(<BlockReasonPropertyRow reason={hidden} />)).not.toContain("href");
  });
});
