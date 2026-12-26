// @ts-check
/**
 * The sales desk: every sales operation of one company, over a narrow port
 * the core implements (state file, vault, decision cards, runs, assets,
 * comments). The plugin's routes (`routes.js`) call it; agents reach it through them.
 *
 * The publication tool is `publish`: it reads the mandate, asks the mandate
 * guard, and only then resolves the channel's secrets and posts. Every
 * publication is journaled with its tracked URL; quota alerts are posted
 * once per month on the issues of the active mandates.
 */

import { normalizeSale, summarizeSales } from "./attribution.js";
import { CALIBRATION_SIZE, checkPublication, publishedCount } from "./guard.js";
import { contentHash, firstCampaign, settleValidation, settleVerdict, validationDetails } from "./mandates.js";
import { listGumroadSales, postToBluesky, uploadYouTubeShort } from "./providers.js";
import { DEFAULT_QUOTAS, dueAlerts, monthStart, quotaStatus, reserveCharacters, rollUsage, runsRefusal } from "./quotas.js";
import { trackedUrl, utmFor } from "./utm.js";

/** Secrets the desk reads from the company vault, by channel. */
export const SECRET_NAMES = Object.freeze({
  gumroad: ["GUMROAD_ACCESS_TOKEN"],
  bluesky: ["BLUESKY_HANDLE", "BLUESKY_APP_PASSWORD"],
  youtube: ["YOUTUBE_CLIENT_JSON", "YOUTUBE_REFRESH_TOKEN"],
});

/** Publications kept in the journal, per company. */
export const JOURNAL_LIMIT = 1000;

/** How long Gumroad sales are reused before being read again. */
export const SALES_CACHE_MS = 5 * 60_000;

/** The sales page starts with Engawa; its Gumroad product does not exist yet. */
export const DEFAULT_PRODUCTS = Object.freeze([
  Object.freeze({ id: "engawa", name: "Engawa", gumroadProductId: null, goalId: null, pageUrl: "https://kitsunewisp.com/engawa", utmPrefix: "engawa" }),
]);

/**
 * @typedef {import("./utm.js").Product} Product
 * @typedef {import("./mandates.js").Mandate} Mandate
 * @typedef {import("./quotas.js").Usage} Usage
 * @typedef {{ elevenlabsCharsPerMonth: number, agentRunsPerMonth: number, alertRatio: number, salesAgentId: string | null }} Quotas
 * @typedef {{
 *   id: string, mandateId: string, productId: string, channel: string, contentId: string,
 *   url: string, trackedUrl: string, utm: import("./utm.js").Utm, calibrated: boolean,
 *   publishedAt: string, actor: string,
 * }} Publication
 * @typedef {{ products: Product[], quotas: Quotas, mandates: Mandate[], publications: Publication[], usage: Usage }} SalesState
 * @typedef {{ status: string, outcome: string | null }} CardState
 * @typedef {{
 *   read(companyId: string): Promise<Partial<SalesState> | null>,
 *   update(companyId: string, change: (stored: Partial<SalesState> | null) => SalesState): Promise<SalesState>,
 *   secret(companyId: string, name: string): Promise<string | null>,
 *   hasSecret(companyId: string, name: string): Promise<boolean>,
 *   createConfirmation(companyId: string, issueId: string, card: { key: string, title: string, prompt: string, details: string, acceptLabel: string, rejectLabel: string }): Promise<{ id: string }>,
 *   card(companyId: string, interactionId: string): Promise<CardState | null>,
 *   issueExists(companyId: string, issueId: string): Promise<boolean>,
 *   comment(companyId: string, issueId: string, body: string, reason: string): Promise<void>,
 *   notify(companyId: string, title: string, body: string, topic: string): Promise<void>,
 *   runsSince(companyId: string, agentId: string, since: Date): Promise<number>,
 *   readAsset(companyId: string, assetId: string): Promise<{ bytes: Uint8Array, contentType: string } | null>,
 *   newId(): string,
 *   fetch: typeof fetch,
 *   now(): Date,
 * }} SalesPort
 */

export class SalesError extends Error {
  /** @param {number} status @param {string} code @param {string} message */
  constructor(status, code, message) {
    super(message);
    this.name = "SalesError";
    this.status = status;
    this.code = code;
  }
}

/** @param {Partial<SalesState> | null | undefined} stored @param {Date} now @returns {SalesState} */
export function withDefaults(stored, now) {
  return {
    products: stored?.products ?? DEFAULT_PRODUCTS.map((product) => ({ ...product })),
    quotas: {
      elevenlabsCharsPerMonth: stored?.quotas?.elevenlabsCharsPerMonth ?? DEFAULT_QUOTAS.elevenlabsCharsPerMonth,
      agentRunsPerMonth: stored?.quotas?.agentRunsPerMonth ?? DEFAULT_QUOTAS.agentRunsPerMonth,
      alertRatio: stored?.quotas?.alertRatio ?? DEFAULT_QUOTAS.alertRatio,
      salesAgentId: stored?.quotas?.salesAgentId ?? null,
    },
    mandates: stored?.mandates ?? [],
    publications: stored?.publications ?? [],
    usage: rollUsage(stored?.usage, now),
  };
}

export class SalesDesk {
  /** @param {SalesPort} port */
  constructor(port) {
    this.port = port;
    /** @type {Map<string, { at: number, sales: ReturnType<typeof normalizeSale>[] }>} */
    this.salesCache = new Map();
  }

  /** @param {string} companyId */
  async state(companyId) {
    return withDefaults(await this.port.read(companyId), this.port.now());
  }

  /**
   * Read-modify-write of the company's state, defaults applied; a `change` that throws writes nothing.
   * @param {string} companyId
   * @param {(state: SalesState) => SalesState} change
   */
  mutate(companyId, change) {
    return this.port.update(companyId, (stored) => change(withDefaults(stored, this.port.now())));
  }

  /**
   * Settles the validation and verdict cards that were answered since the last read.
   * @param {string} companyId
   */
  async sync(companyId) {
    const current = await this.state(companyId);
    /** @type {Map<string, CardState | null>} */
    const cards = new Map();
    const ids = current.mandates.flatMap((mandate) => [
      ...(mandate.status === "pending_validation" && mandate.validationInteractionId ? [mandate.validationInteractionId] : []),
      ...mandate.verdicts.filter((verdict) => verdict.status === "pending" && verdict.interactionId).map((verdict) => /** @type {string} */ (verdict.interactionId)),
    ]);
    if (ids.length === 0) return current;
    for (const id of ids) cards.set(id, await this.port.card(companyId, id));
    const now = this.port.now();
    return this.mutate(companyId, (state) => ({
      ...state,
      mandates: state.mandates.map((mandate) => {
        const card = mandate.validationInteractionId ? cards.get(mandate.validationInteractionId) : null;
        const settled = card ? settleValidation(mandate, card, now) : mandate;
        return {
          ...settled,
          verdicts: settled.verdicts.map((verdict) => {
            const verdictCard = verdict.interactionId ? cards.get(verdict.interactionId) : null;
            return verdictCard ? settleVerdict(verdict, verdictCard) : verdict;
          }),
        };
      }),
    }));
  }

  /** @param {string} companyId @param {SalesState} state */
  async quotaStatuses(companyId, state) {
    const now = this.port.now();
    const runs = state.quotas.salesAgentId ? await this.port.runsSince(companyId, state.quotas.salesAgentId, monthStart(now)) : 0;
    return {
      elevenlabs: quotaStatus(state.usage.elevenlabsChars, state.quotas.elevenlabsCharsPerMonth, state.quotas.alertRatio),
      agentRuns: quotaStatus(runs, state.quotas.agentRunsPerMonth, state.quotas.alertRatio),
    };
  }

  /**
   * Posts each quota alert due this month on the issues of the active mandates, once.
   * @param {string} companyId
   * @param {SalesState} state
   * @param {Awaited<ReturnType<SalesDesk["quotaStatuses"]>>} statuses
   */
  async alert(companyId, state, statuses) {
    const due = dueAlerts(state.usage, statuses);
    if (due.length === 0) return;
    const issues = [...new Set(state.mandates.filter((mandate) => mandate.status === "active" && mandate.issueId).map((mandate) => /** @type {string} */ (mandate.issueId)))];
    const lines = due.map((key) => {
      const status = statuses[key];
      const label = key === "elevenlabs" ? "ElevenLabs characters" : "Sales agent runs";
      return `- ${label}: ${status.used}/${status.limit} (${Math.round(status.ratio * 100)} %)${status.level === "exceeded" ? ", exceeded: the sales tools now refuse" : ""}`;
    });
    const body = [`**Sales quotas: alert for ${state.usage.month}**`, "", ...lines].join("\n");
    for (const issueId of issues) await this.port.comment(companyId, issueId, body, "quota_alert");
    await this.port.notify(companyId, `Sales quotas: alert for ${state.usage.month}`, lines.map((line) => line.slice(2)).join("\n"), "quota");
    await this.mutate(companyId, (next) => ({
      ...next,
      usage: { ...rollUsage(next.usage, this.port.now()), alerts: [...new Set([...rollUsage(next.usage, this.port.now()).alerts, ...due])] },
    }));
  }

  /**
   * Sales from Gumroad (cached), or null without the token.
   * @param {string} companyId
   * @param {{ refresh?: boolean }} [options]
   */
  async sales(companyId, options = {}) {
    const token = await this.port.secret(companyId, "GUMROAD_ACCESS_TOKEN");
    if (!token) return null;
    const cached = this.salesCache.get(companyId);
    const now = this.port.now().getTime();
    if (cached && !options.refresh && now - cached.at < SALES_CACHE_MS) return cached.sales;
    const raw = await listGumroadSales({ fetch: this.port.fetch, token });
    const sales = raw.map(normalizeSale);
    this.salesCache.set(companyId, { at: now, sales });
    return sales;
  }

  /**
   * Everything the sales page shows.
   * @param {string} companyId
   * @param {{ refresh?: boolean }} [options]
   */
  async overview(companyId, options = {}) {
    const state = await this.sync(companyId);
    const statuses = await this.quotaStatuses(companyId, state);
    await this.alert(companyId, state, statuses);
    /** @type {{ state: "unconfigured" } | { state: "error", message: string } | { state: "ok", summary: ReturnType<typeof summarizeSales> }} */
    let sales;
    try {
      const list = await this.sales(companyId, options);
      sales = list ? { state: "ok", summary: summarizeSales(list, state.products) } : { state: "unconfigured" };
    } catch (error) {
      sales = { state: "error", message: error instanceof Error ? error.message : String(error) };
    }
    /** @type {Record<string, boolean>} */
    const secrets = {};
    for (const name of Object.values(SECRET_NAMES).flat()) secrets[name] = await this.port.hasSecret(companyId, name);
    return {
      products: state.products,
      quotas: { settings: state.quotas, month: state.usage.month, ...statuses },
      mandates: state.mandates.map((mandate) => ({
        ...mandate,
        published: publishedCount(state.publications, mandate.id),
        calibrationSize: CALIBRATION_SIZE,
      })),
      publications: state.publications.slice(-50).reverse(),
      sales,
      secrets,
    };
  }

  /**
   * @param {string} companyId
   * @param {{ products: Product[], quotas: Quotas }} settings
   */
  async saveSettings(companyId, settings) {
    const ids = settings.products.map((product) => product.id);
    if (new Set(ids).size !== ids.length) throw new SalesError(422, "duplicate_product", "Two products share an id.");
    const state = await this.state(companyId);
    const used = state.mandates.filter((mandate) => mandate.status !== "ended" && mandate.status !== "rejected" && !ids.includes(mandate.productId));
    if (used.length > 0) throw new SalesError(409, "product_in_use", `Product "${used[0]?.productId}" has a live mandate: end it first.`);
    this.salesCache.delete(companyId);
    return this.mutate(companyId, (current) => ({ ...current, products: settings.products, quotas: settings.quotas }));
  }

  /**
   * A draft mandate; calibration defaults to on for the first campaign of the product.
   * @param {string} companyId
   * @param {{ productId: string, target: string, offer: string, tone: string, channels: string[], maxPerWeek: Record<string, number>, calibration?: boolean }} input
   */
  async createMandate(companyId, input) {
    const state = await this.state(companyId);
    if (!state.products.some((product) => product.id === input.productId)) {
      throw new SalesError(422, "unknown_product", `Unknown product "${input.productId}".`);
    }
    const channels = [...new Set(input.channels)];
    /** @type {Record<string, number>} */
    const maxPerWeek = {};
    for (const channel of channels) maxPerWeek[channel] = input.maxPerWeek[channel] ?? 0;
    /** @type {Mandate} */
    const mandate = {
      id: this.port.newId(),
      productId: input.productId,
      target: input.target,
      offer: input.offer,
      tone: input.tone,
      channels,
      maxPerWeek,
      budgetEur: 0,
      calibration: input.calibration ?? firstCampaign(state.mandates, input.productId),
      status: "draft",
      issueId: null,
      validationInteractionId: null,
      verdicts: [],
      createdAt: this.port.now().toISOString(),
      activatedAt: null,
      endedAt: null,
    };
    await this.mutate(companyId, (current) => ({ ...current, mandates: [...current.mandates, mandate] }));
    return mandate;
  }

  /** @param {SalesState} state @param {string} mandateId */
  mandate(state, mandateId) {
    const mandate = state.mandates.find((entry) => entry.id === mandateId);
    if (!mandate) throw new SalesError(404, "mandate_not_found", "Mandate not found.");
    return mandate;
  }

  /**
   * Sends a draft (or rejected) mandate for human validation: a decision card on `issueId`.
   * @param {string} companyId @param {string} mandateId @param {string} issueId
   */
  async submitMandate(companyId, mandateId, issueId) {
    const state = await this.state(companyId);
    const mandate = this.mandate(state, mandateId);
    if (mandate.status !== "draft" && mandate.status !== "rejected") {
      throw new SalesError(409, "mandate_not_draft", `Mandate is ${mandate.status}: only a draft or rejected mandate is submitted.`);
    }
    if (!(await this.port.issueExists(companyId, issueId))) throw new SalesError(422, "unknown_issue", "Issue not found in this company.");
    const product = state.products.find((entry) => entry.id === mandate.productId);
    if (!product) throw new SalesError(422, "unknown_product", `Unknown product "${mandate.productId}".`);
    const card = await this.port.createConfirmation(companyId, issueId, {
      key: `sales:mandate:${mandate.id}:${this.port.now().getTime()}`,
      title: `Campaign mandate: ${product.name}`,
      prompt: `Validate this campaign mandate for ${product.name}?`,
      details: validationDetails(mandate, product),
      acceptLabel: "Activate the mandate",
      rejectLabel: "Reject",
    });
    return this.updateMandate(companyId, mandateId, (current) => ({ ...current, status: "pending_validation", issueId, validationInteractionId: card.id }));
  }

  /** @param {string} companyId @param {string} mandateId */
  async endMandate(companyId, mandateId) {
    const state = await this.state(companyId);
    const mandate = this.mandate(state, mandateId);
    if (mandate.status === "ended") return mandate;
    return this.updateMandate(companyId, mandateId, (current) => ({ ...current, status: "ended", endedAt: this.port.now().toISOString() }));
  }

  /**
   * @param {string} companyId @param {string} mandateId
   * @param {(mandate: Mandate) => Mandate} change
   */
  async updateMandate(companyId, mandateId, change) {
    const next = await this.mutate(companyId, (state) => ({
      ...state,
      mandates: state.mandates.map((mandate) => (mandate.id === mandateId ? change(mandate) : mandate)),
    }));
    return this.mandate(next, mandateId);
  }

  /**
   * Books ElevenLabs characters before a synthesis; refused beyond the monthly quota.
   * @param {string} companyId @param {number} characters
   */
  async reserveVoice(companyId, characters) {
    const now = this.port.now();
    const state = await this.state(companyId);
    const verdict = reserveCharacters(state.usage, characters, state.quotas.elevenlabsCharsPerMonth, now);
    if (!verdict.ok) throw new SalesError(409, "quota_exceeded", verdict.reason);
    const next = await this.mutate(companyId, (current) => {
      const again = reserveCharacters(current.usage, characters, current.quotas.elevenlabsCharsPerMonth, now);
      if (!again.ok) throw new SalesError(409, "quota_exceeded", again.reason);
      return { ...current, usage: again.usage };
    });
    const statuses = await this.quotaStatuses(companyId, next);
    await this.alert(companyId, next, statuses);
    return { month: next.usage.month, used: next.usage.elevenlabsChars, limit: next.quotas.elevenlabsCharsPerMonth };
  }

  /**
   * The publication tool. Refuses with `{ published: false, code, reason }`
   * (and, in calibration, opens the verdict card); publishes otherwise.
   * @param {string} companyId
   * @param {{ type: "agent", agentId: string } | { type: "board", userId: string }} actor
   * @param {{ mandateId: string, channel: string, contentId: string, text: string, title?: string | null, videoAssetId?: string | null, langs?: string[] }} input
   * @returns {Promise<{ published: true, publication: Publication } | { published: false, code: string, reason: string, interactionId?: string }>}
   */
  async publish(companyId, actor, input) {
    const state = await this.sync(companyId);
    if (actor.type === "agent" && state.quotas.salesAgentId && actor.agentId !== state.quotas.salesAgentId) {
      throw new SalesError(403, "not_sales_agent", "Only the company's sales agent publishes under its mandates.");
    }
    const mandate = state.mandates.find((entry) => entry.id === input.mandateId) ?? null;
    const statuses = await this.quotaStatuses(companyId, state);
    const quotaRefusal =
      runsRefusal(statuses.agentRuns.used, statuses.agentRuns.limit) ??
      (statuses.elevenlabs.level === "exceeded" ? `ElevenLabs quota exceeded: ${statuses.elevenlabs.used}/${statuses.elevenlabs.limit} this month.` : null);
    const hash = contentHash(input);
    const verdict = checkPublication({
      mandate,
      channel: input.channel,
      contentId: input.contentId,
      contentHash: hash,
      publications: state.publications,
      now: this.port.now(),
      quotaRefusal,
    });
    await this.alert(companyId, state, statuses);
    if (!verdict.allowed) {
      if (verdict.code === "calibration_verdict_required" && mandate) {
        const interactionId = await this.askVerdict(companyId, state, mandate, input, hash);
        return { published: false, code: verdict.code, reason: verdict.reason, interactionId };
      }
      return { published: false, code: verdict.code, reason: verdict.reason };
    }
    const active = /** @type {Mandate} */ (mandate);
    const product = state.products.find((entry) => entry.id === active.productId);
    if (!product) throw new SalesError(422, "unknown_product", `Unknown product "${active.productId}".`);
    const utm = utmFor(product, active, input.channel, input.contentId);
    const link = trackedUrl(product.pageUrl, utm);
    const posted = await this.post(companyId, input, link);
    /** @type {Publication} */
    const publication = {
      id: this.port.newId(),
      mandateId: active.id,
      productId: product.id,
      channel: input.channel,
      contentId: input.contentId,
      url: posted.url,
      trackedUrl: link,
      utm,
      calibrated: verdict.calibrated,
      publishedAt: this.port.now().toISOString(),
      actor: actor.type === "agent" ? `agent:${actor.agentId}` : `user:${actor.userId}`,
    };
    await this.mutate(companyId, (current) => ({ ...current, publications: [...current.publications, publication].slice(-JOURNAL_LIMIT) }));
    return { published: true, publication };
  }

  /**
   * @param {string} companyId
   * @param {{ channel: string, text: string, title?: string | null, videoAssetId?: string | null, langs?: string[] }} input
   * @param {string} link
   */
  async post(companyId, input, link) {
    const need = async (/** @type {string} */ name) => {
      const value = await this.port.secret(companyId, name);
      if (!value) throw new SalesError(409, "missing_secret", `Secret ${name} is missing from the company vault.`);
      return value;
    };
    if (input.channel === "bluesky") {
      return postToBluesky({
        fetch: this.port.fetch,
        handle: await need("BLUESKY_HANDLE"),
        appPassword: await need("BLUESKY_APP_PASSWORD"),
        text: input.text,
        link,
        langs: input.langs,
        now: this.port.now(),
      });
    }
    if (!input.videoAssetId) throw new SalesError(422, "video_required", "A YouTube Short needs videoAssetId, an uploaded video asset.");
    const video = await this.port.readAsset(companyId, input.videoAssetId);
    if (!video) throw new SalesError(422, "unknown_asset", "Video asset not found in this company.");
    return uploadYouTubeShort({
      fetch: this.port.fetch,
      clientJson: await need("YOUTUBE_CLIENT_JSON"),
      refreshToken: await need("YOUTUBE_REFRESH_TOKEN"),
      title: input.title?.trim() || input.text.slice(0, 90),
      description: `${input.text}\n\n${link}`,
      video,
    });
  }

  /**
   * Opens the calibration card of a content and records its pending verdict.
   * @param {string} companyId @param {SalesState} state @param {Mandate} mandate
   * @param {{ channel: string, contentId: string, text: string, title?: string | null, videoAssetId?: string | null }} input
   * @param {string} hash
   */
  async askVerdict(companyId, state, mandate, input, hash) {
    if (!mandate.issueId) throw new SalesError(409, "mandate_without_issue", "The mandate has no issue to ask the verdict on.");
    const index = publishedCount(state.publications, mandate.id) + 1;
    const details = [
      `**Channel:** ${input.channel}`,
      `**Content id:** ${input.contentId}`,
      ...(input.title ? [`**Title:** ${input.title}`] : []),
      ...(input.videoAssetId ? [`**Video asset:** ${input.videoAssetId}`] : []),
      "",
      input.text,
    ].join("\n");
    const card = await this.port.createConfirmation(companyId, mandate.issueId, {
      key: `sales:verdict:${mandate.id}:${input.contentId}:${hash}`,
      title: `Calibration ${index}/${CALIBRATION_SIZE}: ${input.contentId}`,
      prompt: `Calibration content ${index} of ${CALIBRATION_SIZE}: may it be published on ${input.channel}?`,
      details,
      acceptLabel: "Approve",
      rejectLabel: "Reject",
    });
    await this.updateMandate(companyId, mandate.id, (current) => ({
      ...current,
      verdicts: [
        ...current.verdicts.filter((entry) => !(entry.contentId === input.contentId && entry.contentHash === hash)),
        { contentId: input.contentId, contentHash: hash, status: "pending", interactionId: card.id },
      ],
    }));
    return card.id;
  }
}
