// @ts-check
/**
 * UTM tags of a publication: `utm_source` is the channel, `utm_campaign` the
 * product prefix plus the mandate, `utm_content` the content id. The page
 * URL of the product receives them, so a Gumroad sale names its campaign.
 */

/**
 * @typedef {{ id: string, name: string, gumroadProductId: string | null, goalId: string | null, pageUrl: string, utmPrefix: string }} Product
 * @typedef {{ source: string, medium: string, campaign: string, content: string }} Utm
 */

/**
 * @param {Pick<Product, "utmPrefix">} product
 * @param {{ id: string }} mandate
 */
export function campaignTag(product, mandate) {
  return `${product.utmPrefix}-${mandate.id.slice(0, 8)}`;
}

/**
 * @param {Pick<Product, "utmPrefix">} product
 * @param {{ id: string }} mandate
 * @param {string} channel
 * @param {string} contentId
 * @returns {Utm}
 */
export function utmFor(product, mandate, channel, contentId) {
  return { source: channel, medium: "social", campaign: campaignTag(product, mandate), content: contentId };
}

/**
 * @param {string} pageUrl
 * @param {Utm} utm
 */
export function trackedUrl(pageUrl, utm) {
  const url = new URL(pageUrl);
  for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) url.searchParams.delete(key);
  url.searchParams.set("utm_source", utm.source);
  url.searchParams.set("utm_medium", utm.medium);
  url.searchParams.set("utm_campaign", utm.campaign);
  url.searchParams.set("utm_content", utm.content);
  return url.toString();
}
