// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SalesPage } from "../src/page.js";
import type { Mandate, Overview } from "../src/types.js";
import { fake } from "./fake-ui.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement;

const status = (used: number, limit: number, level: "ok" | "alert" | "exceeded" = "ok") => ({ used, limit, ratio: used / limit, level });

function overview(extra: Partial<Overview> = {}): Overview {
  return {
    products: [{ id: "engawa", name: "Engawa", gumroadProductId: null, goalId: null, pageUrl: "https://kitsunewisp.com/engawa", utmPrefix: "engawa" }],
    quotas: {
      settings: { elevenlabsCharsPerMonth: 30000, agentRunsPerMonth: 80, alertRatio: 0.8, salesAgentId: null },
      month: "2026-12",
      elevenlabs: status(24000, 30000, "alert"),
      agentRuns: status(3, 80),
    },
    mandates: [],
    publications: [],
    sales: { state: "unconfigured" },
    secrets: { GUMROAD_ACCESS_TOKEN: false, BLUESKY_HANDLE: true },
    ...extra,
  };
}

function mandate(extra: Partial<Mandate> = {}): Mandate {
  return {
    id: "m1",
    productId: "engawa",
    target: "A2 learners",
    offer: "19 €",
    tone: "warm",
    channels: ["bluesky"],
    maxPerWeek: { bluesky: 3 },
    budgetEur: 0,
    calibration: true,
    status: "draft",
    issueId: null,
    validationInteractionId: null,
    verdicts: [],
    createdAt: "2026-12-09T00:00:00.000Z",
    activatedAt: null,
    endedAt: null,
    published: 0,
    calibrationSize: 5,
    ...extra,
  };
}

async function flush() {
  for (let i = 0; i < 5; i += 1) await act(async () => await Promise.resolve());
}

async function render(data: Overview) {
  fake.get = () => data;
  root = createRoot(container);
  await act(async () => root!.render(createElement(SalesPage)));
  await flush();
}

function section(name: string) {
  return container.querySelector<HTMLElement>(`[data-sales-section="${name}"]`)!;
}

function button(scope: HTMLElement, text: string) {
  const found = [...scope.querySelectorAll("button")].find((entry) => entry.textContent?.includes(text));
  if (!found) throw new Error(`no button ${text}`);
  return found;
}

function type(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!;
  setter.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  fake.reset();
  container = document.createElement("div");
  document.body.append(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container.remove();
});

describe("SalesPage", () => {
  it("says the Gumroad token is missing instead of failing", async () => {
    await render(overview());
    expect(fake.calls[0]).toEqual(["get", "/companies/c1/sales"]);
    expect(section("sales").textContent).toContain("No Gumroad token");
    expect(section("secrets").textContent).toContain("GUMROAD_ACCESS_TOKEN");
    expect(section("secrets").textContent).toContain("missing");
  });

  it("shows a Gumroad failure as an alert", async () => {
    await render(overview({ sales: { state: "error", message: "Gumroad: listing sales failed with HTTP 401" } }));
    expect(section("sales").querySelector("[role=alert]")!.textContent).toContain("HTTP 401");
  });

  it("shows sales and revenue per product, channel and campaign", async () => {
    await render(
      overview({
        sales: {
          state: "ok",
          summary: {
            currency: "eur",
            totals: { sales: 3, refunds: 1, grossCents: 5700, refundedCents: 1900, netCents: 3800 },
            products: [{ productId: "engawa", name: "Engawa", sales: 3, refunds: 1, grossCents: 5700, refundedCents: 1900, netCents: 3800 }],
            channels: [
              { channel: "bluesky", sales: 2, refunds: 0, netCents: 3800 },
              { channel: "direct", sales: 1, refunds: 1, netCents: 0 },
            ],
            campaigns: [{ campaign: "engawa-00000001", sales: 2, refunds: 0, netCents: 3800 }],
          },
        },
      }),
    );
    const text = section("sales").textContent!;
    expect(text).toContain("Engawa");
    expect(text).toContain("Bluesky");
    expect(text).toContain("Direct");
    expect(text).toContain("engawa-00000001");
    expect(text).toMatch(/38[.,]00/);
  });

  it("shows the month's quotas with their level", async () => {
    await render(overview());
    expect(section("quotas").textContent).toContain("Quotas for 2026-12");
    expect(section("quotas").querySelector("[data-quota-level=alert]")!.textContent).toContain("24000/30000");
    expect(section("quotas").textContent).toContain("Choose the sales agent");
  });

  it("drafts a mandate with its channels, volume and calibration", async () => {
    await render(overview());
    const form = container.querySelector<HTMLFormElement>("[data-sales-form=mandate]")!;
    await act(async () => {
      type(form.querySelector("textarea[name=target]")!, "A2 learners");
      type(form.querySelector("textarea[name=offer]")!, "19 € launch");
      type(form.querySelector("textarea[name=tone]")!, "warm");
    });
    await act(async () => button(form, "Create the draft").click());
    await flush();
    expect(fake.calls).toContainEqual([
      "post",
      "/companies/c1/sales/mandates",
      { productId: "engawa", target: "A2 learners", offer: "19 € launch", tone: "warm", channels: ["bluesky", "youtube"], maxPerWeek: { bluesky: 3, youtube: 3 }, calibration: true },
    ]);
    expect(fake.toasts).toContainEqual({ title: "Mandate drafted", tone: "success" });
  });

  it("asks the validation of a draft on an issue", async () => {
    await render(overview({ mandates: [mandate()] }));
    const row = container.querySelector<HTMLElement>("[data-mandate=m1]")!;
    expect(row.textContent).toContain("Draft");
    expect(row.textContent).toContain("Calibration 0/5");
    await act(async () => type(row.querySelector("input")!, "5f0c1d6e-0000-4000-8000-000000000001"));
    await act(async () => button(row, "Ask for validation").click());
    await flush();
    expect(fake.calls).toContainEqual(["post", "/companies/c1/sales/mandates/m1/submit", { issueId: "5f0c1d6e-0000-4000-8000-000000000001" }]);
  });

  it("reports a refused action in a toast", async () => {
    await render(overview({ mandates: [mandate({ status: "active" })] }));
    fake.post = () => {
      throw new Error("Mandate not found.");
    };
    await act(async () => button(container.querySelector("[data-mandate=m1]")!, "End").click());
    await flush();
    expect(fake.toasts).toContainEqual({ title: "Sales action failed", body: "Mandate not found.", tone: "error" });
  });

  it("lists the latest publications with their campaign", async () => {
    await render(
      overview({
        publications: [
          {
            id: "p1",
            mandateId: "m1",
            productId: "engawa",
            channel: "youtube",
            contentId: "short-1",
            url: "https://youtube.com/shorts/v1",
            trackedUrl: "https://kitsunewisp.com/engawa?utm_source=youtube",
            utm: { source: "youtube", medium: "social", campaign: "engawa-m1", content: "short-1" },
            calibrated: true,
            publishedAt: "2026-12-09T00:00:00.000Z",
          },
        ],
      }),
    );
    const link = section("publications").querySelector("a")!;
    expect(link.getAttribute("href")).toBe("https://youtube.com/shorts/v1");
    expect(section("publications").textContent).toContain("YouTube Shorts");
    expect(section("publications").textContent).toContain("engawa-m1");
  });

  it("saves products and quotas", async () => {
    await render(overview());
    const form = container.querySelector<HTMLFormElement>("[data-sales-form=settings]")!;
    const gumroad = [...form.querySelectorAll("label")].find((label) => label.textContent?.startsWith("Gumroad product id"))!.querySelector("input")!;
    await act(async () => type(gumroad, "abc123"));
    await act(async () => button(form, "Save").click());
    await flush();
    const put = fake.calls.find((call) => call[0] === "put")!;
    expect(put[1]).toBe("/companies/c1/sales/settings");
    expect((put[2] as { products: Array<{ gumroadProductId: string }> }).products[0]!.gumroadProductId).toBe("abc123");
  });
});
