import { describe, expect, it } from "vitest";
import { channelOf, normalizeSale, summarizeSales } from "../src/attribution.js";
import { campaignTag, trackedUrl, utmFor } from "../src/utm.js";

const products = [
  { id: "engawa", name: "Engawa", gumroadProductId: "gum-engawa", goalId: null, pageUrl: "https://kitsunewisp.com/engawa", utmPrefix: "engawa" },
  { id: "kit", name: "Kit", gumroadProductId: "gum-kit", goalId: null, pageUrl: "https://kitsunewisp.com/kit", utmPrefix: "kit" },
];

function raw(overrides: Record<string, unknown> = {}) {
  return {
    id: "s1",
    product_id: "gum-engawa",
    product_name: "Engawa",
    created_at: "2026-12-08T10:00:00Z",
    price: 1900,
    currency: "eur",
    refunded: false,
    partially_refunded: false,
    referrer: "",
    ...overrides,
  };
}

describe("channelOf (UTM attribution)", () => {
  it("prefers utm_source, with aliases", () => {
    expect(channelOf({ source: "Bluesky", referrer: "https://youtube.com/" })).toBe("bluesky");
    expect(channelOf({ source: "bsky", referrer: null })).toBe("bluesky");
    expect(channelOf({ source: "yt", referrer: null })).toBe("youtube");
    expect(channelOf({ source: "newsletter", referrer: null })).toBe("newsletter");
  });

  it("falls back on the referrer host", () => {
    expect(channelOf({ source: null, referrer: "https://bsky.app/profile/kitsunewisp.com" })).toBe("bluesky");
    expect(channelOf({ source: null, referrer: "https://m.youtube.com/shorts/abc" })).toBe("youtube");
    expect(channelOf({ source: null, referrer: "https://youtu.be/abc" })).toBe("youtube");
    expect(channelOf({ source: null, referrer: "https://www.kitsunewisp.com/engawa" })).toBe("kitsunewisp.com");
  });

  it("is direct without source or usable referrer", () => {
    expect(channelOf({ source: null, referrer: "" })).toBe("direct");
    expect(channelOf({ source: "", referrer: "direct" })).toBe("direct");
    expect(channelOf({ source: null, referrer: "not a url" })).toBe("direct");
  });
});

describe("normalizeSale", () => {
  it("reads price, refunds, currency and UTM fields from a Gumroad sale", () => {
    expect(normalizeSale(raw({ utm_source: "bluesky", utm_campaign: "engawa-1234abcd" }))).toEqual({
      id: "s1",
      gumroadProductId: "gum-engawa",
      productName: "Engawa",
      createdAt: "2026-12-08T10:00:00Z",
      priceCents: 1900,
      refundedCents: 0,
      currency: "eur",
      channel: "bluesky",
      campaign: "engawa-1234abcd",
    });
  });

  it("counts a full refund as the whole price, a partial one by its amount", () => {
    expect(normalizeSale(raw({ refunded: true })).refundedCents).toBe(1900);
    expect(normalizeSale(raw({ partially_refunded: true, amount_refunded_in_cents: 500 })).refundedCents).toBe(500);
  });
});

describe("summarizeSales", () => {
  const sales = [
    raw({ id: "1", utm_source: "bluesky" }),
    raw({ id: "2", utm_source: "bluesky", refunded: true }),
    raw({ id: "3", referrer: "https://youtube.com/shorts/x" }),
    raw({ id: "4", product_id: "gum-kit", product_name: "Kit", price: 2900 }),
    raw({ id: "5", product_id: "gum-unknown", product_name: "Other", price: 500 }),
  ].map(normalizeSale);

  it("totals sales, revenue and refunds", () => {
    const summary = summarizeSales(sales, products);
    expect(summary.currency).toBe("eur");
    expect(summary.totals).toEqual({ sales: 5, refunds: 1, grossCents: 9100, refundedCents: 1900, netCents: 7200 });
  });

  it("splits by configured product (other products grouped) and by channel", () => {
    const summary = summarizeSales(sales, products);
    const engawa = summary.products.find((row) => row.productId === "engawa")!;
    expect(engawa).toMatchObject({ name: "Engawa", sales: 3, refunds: 1, grossCents: 5700, refundedCents: 1900, netCents: 3800 });
    expect(engawa.channels).toEqual([
      { channel: "bluesky", sales: 2, refunds: 1, netCents: 1900 },
      { channel: "youtube", sales: 1, refunds: 0, netCents: 1900 },
    ]);
    expect(summary.products.find((row) => row.productId === "kit")).toMatchObject({ sales: 1, netCents: 2900 });
    expect(summary.products.find((row) => row.productId === null)).toMatchObject({ name: "Other products", sales: 1, netCents: 500 });
    expect(summary.channels.map((row) => row.channel)).toEqual(["direct", "bluesky", "youtube"]);
  });

  it("keeps configured products without sales, with zeros", () => {
    const summary = summarizeSales([], products);
    expect(summary.totals).toEqual({ sales: 0, refunds: 0, grossCents: 0, refundedCents: 0, netCents: 0 });
    expect(summary.products.map((row) => [row.productId, row.sales])).toEqual([["engawa", 0], ["kit", 0]]);
    expect(summary.currency).toBeNull();
  });
});

describe("UTM links", () => {
  const mandate = { id: "1234abcd-0000-4000-8000-000000000000" };

  it("tags a campaign with the product prefix and the mandate", () => {
    expect(campaignTag(products[0]!, mandate)).toBe("engawa-1234abcd");
  });

  it("builds the tracked page URL of a publication", () => {
    const utm = utmFor(products[0]!, mandate, "bluesky", "post-1");
    expect(utm).toEqual({ source: "bluesky", medium: "social", campaign: "engawa-1234abcd", content: "post-1" });
    expect(trackedUrl(products[0]!.pageUrl, utm)).toBe(
      "https://kitsunewisp.com/engawa?utm_source=bluesky&utm_medium=social&utm_campaign=engawa-1234abcd&utm_content=post-1",
    );
  });

  it("keeps the page's own query and replaces stale UTM values", () => {
    const utm = utmFor(products[0]!, mandate, "youtube", "short 1");
    expect(trackedUrl("https://kitsunewisp.com/engawa?lang=fr&utm_source=old", utm)).toBe(
      "https://kitsunewisp.com/engawa?lang=fr&utm_source=youtube&utm_medium=social&utm_campaign=engawa-1234abcd&utm_content=short+1",
    );
  });
});
