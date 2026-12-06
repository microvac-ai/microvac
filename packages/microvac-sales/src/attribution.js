// @ts-check
/**
 * Sales attribution: a Gumroad sale's channel is its `utm_source`, else the
 * host of its referrer, else `direct`; its campaign is its `utm_campaign`.
 * Totals per product (configured products by their Gumroad id, the rest
 * grouped) and per channel. Amounts stay in cents of the seller currency.
 */

/** @typedef {import("./utm.js").Product} Product */
/**
 * @typedef {{
 *   id: string, gumroadProductId: string, productName: string, createdAt: string,
 *   priceCents: number, refundedCents: number, currency: string | null, channel: string, campaign: string | null,
 * }} Sale
 * @typedef {{ sales: number, refunds: number, grossCents: number, refundedCents: number, netCents: number }} Totals
 * @typedef {{ channel: string, sales: number, refunds: number, netCents: number }} ChannelRow
 */

const SOURCE_ALIASES = /** @type {Record<string, string>} */ ({ bsky: "bluesky", yt: "youtube", "youtube-shorts": "youtube" });

/** @type {Array<[RegExp, string]>} */
const REFERRER_HOSTS = [
  [/(^|\.)bsky\.(app|social)$/, "bluesky"],
  [/(^|\.)youtube\.com$/, "youtube"],
  [/(^|\.)youtu\.be$/, "youtube"],
  [/(^|\.)gumroad\.com$/, "gumroad"],
];

/** @param {unknown} value */
function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

/** @param {unknown} value */
function cents(value) {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) ? Math.round(number) : 0;
}

/**
 * @param {{ source: string | null, referrer: string | null }} sale
 * @returns {string}
 */
export function channelOf({ source, referrer }) {
  const tag = text(source).toLowerCase();
  if (tag) return SOURCE_ALIASES[tag] ?? tag;
  const ref = text(referrer);
  if (!ref || ref === "direct") return "direct";
  let host;
  try {
    host = new URL(ref).hostname.toLowerCase();
  } catch {
    return "direct";
  }
  for (const [pattern, channel] of REFERRER_HOSTS) if (pattern.test(host)) return channel;
  return host.replace(/^www\./, "") || "direct";
}

/**
 * @param {Record<string, unknown>} raw a sale of `GET /v2/sales`
 * @returns {Sale}
 */
export function normalizeSale(raw) {
  const priceCents = cents(raw.price);
  const refundedCents = raw.refunded === true ? priceCents : raw.partially_refunded === true ? cents(raw.amount_refunded_in_cents) : 0;
  return {
    id: text(raw.id),
    gumroadProductId: text(raw.product_id),
    productName: text(raw.product_name),
    createdAt: text(raw.created_at),
    priceCents,
    refundedCents,
    currency: text(raw.currency).toLowerCase() || null,
    channel: channelOf({ source: text(raw.utm_source) || null, referrer: text(raw.referrer) || null }),
    campaign: text(raw.utm_campaign) || null,
  };
}

/** @returns {Totals} */
function zero() {
  return { sales: 0, refunds: 0, grossCents: 0, refundedCents: 0, netCents: 0 };
}

/** @param {Totals} totals @param {Sale} sale */
function add(totals, sale) {
  totals.sales += 1;
  if (sale.refundedCents > 0) totals.refunds += 1;
  totals.grossCents += sale.priceCents;
  totals.refundedCents += sale.refundedCents;
  totals.netCents += sale.priceCents - sale.refundedCents;
}

/**
 * Rows by key, most sales first.
 * @param {Sale[]} sales
 * @param {(sale: Sale) => string} keyOf
 * @returns {Array<{ key: string, sales: number, refunds: number, netCents: number }>}
 */
function groupBy(sales, keyOf) {
  /** @type {Map<string, { key: string, sales: number, refunds: number, netCents: number }>} */
  const groups = new Map();
  for (const sale of sales) {
    const key = keyOf(sale);
    const row = groups.get(key) ?? { key, sales: 0, refunds: 0, netCents: 0 };
    row.sales += 1;
    if (sale.refundedCents > 0) row.refunds += 1;
    row.netCents += sale.priceCents - sale.refundedCents;
    groups.set(key, row);
  }
  return [...groups.values()].sort((a, b) => b.sales - a.sales || b.netCents - a.netCents || a.key.localeCompare(b.key));
}

/** @param {Sale[]} sales @returns {ChannelRow[]} */
function byChannel(sales) {
  return groupBy(sales, (sale) => sale.channel).map(({ key, ...row }) => ({ channel: key, ...row }));
}

/**
 * @param {Sale[]} sales
 * @param {Product[]} products
 */
export function summarizeSales(sales, products) {
  const byGumroadId = new Map(products.filter((product) => product.gumroadProductId).map((product) => [product.gumroadProductId, product]));
  const totals = zero();
  /** @type {Map<string | null, Sale[]>} */
  const perProduct = new Map(products.map((product) => [product.id, []]));
  for (const sale of sales) {
    add(totals, sale);
    const productId = byGumroadId.get(sale.gumroadProductId)?.id ?? null;
    const list = perProduct.get(productId) ?? [];
    list.push(sale);
    perProduct.set(productId, list);
  }
  const productRows = [...perProduct.entries()].map(([productId, list]) => {
    const row = zero();
    for (const sale of list) add(row, sale);
    const name = productId === null ? "Other products" : (products.find((product) => product.id === productId)?.name ?? productId);
    return {
      productId,
      name,
      ...row,
      channels: byChannel(list),
    };
  });
  return {
    currency: sales.find((sale) => sale.currency)?.currency ?? null,
    totals,
    products: productRows,
    channels: byChannel(sales),
    campaigns: groupBy(sales, (sale) => sale.campaign ?? "")
      .filter((row) => row.key)
      .map(({ key, ...row }) => ({ campaign: key, ...row })),
  };
}
