import { describe, expect, it } from "vitest";
import { SalesDesk, SalesError, withDefaults, type SalesPort, type SalesState } from "../src/desk.js";

const COMPANY = "co-1";
const AGENT = "nao";

/** An in-memory port; `fetch` answers the queued responses and records calls. */
function harness(options: { secrets?: Record<string, string>; runs?: number; responses?: Response[] } = {}) {
  let now = new Date("2026-12-10T12:00:00.000Z");
  let state: Partial<SalesState> | null = null;
  let ids = 0;
  const cards = new Map<string, { status: string; outcome: string | null; issueId: string; title: string; details: string }>();
  const comments: Array<{ issueId: string; body: string }> = [];
  const notices: Array<{ title: string; body: string }> = [];
  const calls: string[] = [];
  const responses = [...(options.responses ?? [])];
  const secrets = options.secrets ?? {};
  const port: SalesPort = {
    read: async () => state,
    update: async (_companyId, change) => {
      const next = change(state);
      state = next;
      return next;
    },
    secret: async (_companyId, name) => secrets[name] ?? null,
    hasSecret: async (_companyId, name) => name in secrets,
    createConfirmation: async (_companyId, issueId, card) => {
      const id = `card-${cards.size + 1}`;
      cards.set(id, { status: "pending", outcome: null, issueId, title: card.title, details: card.details });
      return { id };
    },
    card: async (_companyId, id) => cards.get(id) ?? null,
    issueExists: async (_companyId, issueId) => issueId.startsWith("issue"),
    comment: async (_companyId, issueId, body) => void comments.push({ issueId, body }),
    notify: async (_companyId, title, body) => void notices.push({ title, body }),
    runsSince: async () => options.runs ?? 0,
    readAsset: async (_companyId, assetId) => (assetId === "asset-1" ? { bytes: new Uint8Array([1]), contentType: "video/mp4" } : null),
    newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
    fetch: (async (input: string | URL | Request) => {
      calls.push(String(input));
      const next = responses.shift();
      if (!next) throw new Error(`unexpected network call to ${String(input)}`);
      return next;
    }) as typeof fetch,
    now: () => now,
  };
  const answer = (id: string, status: string) => {
    const card = cards.get(id)!;
    card.status = status;
    card.outcome = status;
  };
  return {
    desk: new SalesDesk(port),
    cards,
    comments,
    notices,
    calls,
    answer,
    advance: (days: number) => (now = new Date(now.getTime() + days * 86_400_000)),
    state: () => withDefaults(state, now),
  };
}

function ok(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200 });
}

const blueskySecrets = { BLUESKY_HANDLE: "kw.bsky.social", BLUESKY_APP_PASSWORD: "app-pass" };
const mandateInput = { productId: "engawa", target: "A2 learners", offer: "19 €", tone: "warm", channels: ["bluesky"], maxPerWeek: { bluesky: 10 } };
const bluesky = () => [ok({ did: "did:plc:a", accessJwt: "jwt" }), ok({ uri: "at://did:plc:a/app.bsky.feed.post/r1" })];

async function activeMandate(h: ReturnType<typeof harness>, calibration = false) {
  const mandate = await h.desk.createMandate(COMPANY, { ...mandateInput, calibration });
  const submitted = await h.desk.submitMandate(COMPANY, mandate.id, "issue-1");
  h.answer(submitted.validationInteractionId!, "accepted");
  await h.desk.sync(COMPANY);
  return submitted;
}

describe("SalesDesk", () => {
  it("starts with Engawa and the ADR quotas", async () => {
    const h = harness();
    const state = await h.desk.state(COMPANY);
    expect(state.products.map((product) => [product.id, product.gumroadProductId])).toEqual([["engawa", null]]);
    expect(state.quotas).toEqual({ elevenlabsCharsPerMonth: 30_000, agentRunsPerMonth: 80, alertRatio: 0.8, salesAgentId: null });
  });

  it("shows an explicit empty state without the Gumroad token, and never calls the network", async () => {
    const h = harness();
    const overview = await h.desk.overview(COMPANY);
    expect(overview.sales).toEqual({ state: "unconfigured" });
    expect(overview.secrets.GUMROAD_ACCESS_TOKEN).toBe(false);
    expect(h.calls).toEqual([]);
  });

  it("summarizes the Gumroad sales, cached between two reads", async () => {
    const h = harness({
      secrets: { GUMROAD_ACCESS_TOKEN: "t" },
      responses: [ok({ success: true, sales: [{ id: "s1", product_id: "g", price: 1900, currency: "eur", utm_source: "bluesky" }] })],
    });
    const first = await h.desk.overview(COMPANY);
    expect(first.sales).toMatchObject({ state: "ok", summary: { totals: { sales: 1, netCents: 1900 } } });
    await h.desk.overview(COMPANY);
    expect(h.calls).toHaveLength(1);
  });

  it("reports a Gumroad failure on the page instead of failing it", async () => {
    const h = harness({ secrets: { GUMROAD_ACCESS_TOKEN: "t" }, responses: [new Response("", { status: 500 })] });
    expect((await h.desk.overview(COMPANY)).sales).toEqual({ state: "error", message: "Gumroad: listing sales failed with HTTP 500" });
  });

  it("activates a mandate only once its validation card is accepted", async () => {
    const h = harness();
    const draft = await h.desk.createMandate(COMPANY, mandateInput);
    expect(draft).toMatchObject({ status: "draft", calibration: true, budgetEur: 0 });
    await expect(h.desk.submitMandate(COMPANY, draft.id, "nope")).rejects.toMatchObject({ code: "unknown_issue" });
    const submitted = await h.desk.submitMandate(COMPANY, draft.id, "issue-1");
    expect(submitted.status).toBe("pending_validation");
    const card = h.cards.get(submitted.validationInteractionId!)!;
    expect(card.issueId).toBe("issue-1");
    expect(card.details).toContain("bluesky: 10/week");
    expect((await h.desk.sync(COMPANY)).mandates[0]!.status).toBe("pending_validation");
    h.answer(submitted.validationInteractionId!, "accepted");
    expect((await h.desk.sync(COMPANY)).mandates[0]!.status).toBe("active");
  });

  it("rejects a mandate whose card is rejected, and lets it be resubmitted", async () => {
    const h = harness();
    const draft = await h.desk.createMandate(COMPANY, mandateInput);
    const submitted = await h.desk.submitMandate(COMPANY, draft.id, "issue-1");
    h.answer(submitted.validationInteractionId!, "rejected");
    expect((await h.desk.sync(COMPANY)).mandates[0]!.status).toBe("rejected");
    expect((await h.desk.submitMandate(COMPANY, draft.id, "issue-1")).status).toBe("pending_validation");
    await expect(h.desk.submitMandate(COMPANY, draft.id, "issue-1")).rejects.toMatchObject({ code: "mandate_not_draft" });
  });

  it("refuses to publish under a mandate that is not active, without any network call", async () => {
    const h = harness({ secrets: blueskySecrets });
    const draft = await h.desk.createMandate(COMPANY, mandateInput);
    const result = await h.desk.publish(COMPANY, { type: "agent", agentId: AGENT }, { mandateId: draft.id, channel: "bluesky", contentId: "c1", text: "hi" });
    expect(result).toMatchObject({ published: false, code: "no_active_mandate" });
    expect(h.calls).toEqual([]);
  });

  it("publishes on an allowed channel with the tracked link, and journals it", async () => {
    const h = harness({ secrets: blueskySecrets, responses: bluesky() });
    const mandate = await activeMandate(h);
    const result = await h.desk.publish(COMPANY, { type: "agent", agentId: AGENT }, { mandateId: mandate.id, channel: "bluesky", contentId: "c1", text: "Learn with stories" });
    expect(result.published).toBe(true);
    const publication = result.published ? result.publication : null;
    expect(publication).toMatchObject({
      channel: "bluesky",
      url: "https://bsky.app/profile/kw.bsky.social/post/r1",
      utm: { source: "bluesky", medium: "social", campaign: "engawa-00000000", content: "c1" },
      actor: `agent:${AGENT}`,
    });
    expect(publication!.trackedUrl).toBe("https://kitsunewisp.com/engawa?utm_source=bluesky&utm_medium=social&utm_campaign=engawa-00000000&utm_content=c1");
    expect(h.state().publications).toHaveLength(1);
  });

  it("refuses the volume beyond the weekly maximum", async () => {
    const h = harness({ secrets: blueskySecrets, responses: [...bluesky()] });
    const draft = await h.desk.createMandate(COMPANY, { ...mandateInput, maxPerWeek: { bluesky: 1 }, calibration: false });
    const submitted = await h.desk.submitMandate(COMPANY, draft.id, "issue-1");
    h.answer(submitted.validationInteractionId!, "accepted");
    const actor = { type: "agent" as const, agentId: AGENT };
    expect((await h.desk.publish(COMPANY, actor, { mandateId: draft.id, channel: "bluesky", contentId: "c1", text: "a" })).published).toBe(true);
    expect(await h.desk.publish(COMPANY, actor, { mandateId: draft.id, channel: "bluesky", contentId: "c2", text: "b" })).toMatchObject({ published: false, code: "weekly_volume_exceeded" });
    expect(await h.desk.publish(COMPANY, actor, { mandateId: draft.id, channel: "youtube", contentId: "c3", text: "c" })).toMatchObject({ published: false, code: "channel_not_allowed" });
  });

  it("calibrates: a verdict card first, publication once approved", async () => {
    const h = harness({ secrets: blueskySecrets, responses: bluesky() });
    const mandate = await activeMandate(h, true);
    const actor = { type: "agent" as const, agentId: AGENT };
    const content = { mandateId: mandate.id, channel: "bluesky", contentId: "c1", text: "first" };
    const asked = await h.desk.publish(COMPANY, actor, content);
    expect(asked).toMatchObject({ published: false, code: "calibration_verdict_required" });
    const interactionId = (asked as { interactionId: string }).interactionId;
    expect(h.cards.get(interactionId)!.title).toBe("Calibration 1/5: c1");
    expect(await h.desk.publish(COMPANY, actor, content)).toMatchObject({ published: false, code: "calibration_pending" });
    h.answer(interactionId, "accepted");
    const done = await h.desk.publish(COMPANY, actor, content);
    expect(done.published && done.publication.calibrated).toBe(true);
  });

  it("asks a new verdict when a rejected content is edited", async () => {
    const h = harness({ secrets: blueskySecrets });
    const mandate = await activeMandate(h, true);
    const actor = { type: "agent" as const, agentId: AGENT };
    const asked = await h.desk.publish(COMPANY, actor, { mandateId: mandate.id, channel: "bluesky", contentId: "c1", text: "v1" });
    h.answer((asked as { interactionId: string }).interactionId, "rejected");
    expect(await h.desk.publish(COMPANY, actor, { mandateId: mandate.id, channel: "bluesky", contentId: "c1", text: "v1" })).toMatchObject({ code: "calibration_rejected" });
    expect(await h.desk.publish(COMPANY, actor, { mandateId: mandate.id, channel: "bluesky", contentId: "c1", text: "v2" })).toMatchObject({ code: "calibration_verdict_required" });
  });

  it("lets only the configured sales agent publish", async () => {
    const h = harness({ secrets: blueskySecrets });
    const mandate = await activeMandate(h);
    await h.desk.saveSettings(COMPANY, { products: h.state().products, quotas: { ...h.state().quotas, salesAgentId: AGENT } });
    await expect(
      h.desk.publish(COMPANY, { type: "agent", agentId: "other" }, { mandateId: mandate.id, channel: "bluesky", contentId: "c1", text: "x" }),
    ).rejects.toBeInstanceOf(SalesError);
  });

  it("refuses to publish once the sales agent's runs exceed the quota, and alerts once", async () => {
    const h = harness({ secrets: blueskySecrets, runs: 81 });
    const mandate = await activeMandate(h);
    await h.desk.saveSettings(COMPANY, { products: h.state().products, quotas: { ...h.state().quotas, salesAgentId: AGENT } });
    const content = { mandateId: mandate.id, channel: "bluesky", contentId: "c1", text: "x" };
    expect(await h.desk.publish(COMPANY, { type: "agent", agentId: AGENT }, content)).toMatchObject({ published: false, code: "quota_exceeded", reason: "Agent runs quota reached: 81/80 this month." });
    await h.desk.publish(COMPANY, { type: "agent", agentId: AGENT }, content);
    expect(h.comments).toHaveLength(1);
    expect(h.comments[0]).toMatchObject({ issueId: "issue-1" });
    expect(h.comments[0]!.body).toContain("Sales agent runs: 81/80");
    expect(h.notices).toEqual([{ title: "Sales quotas: alert for 2026-12", body: expect.stringContaining("Sales agent runs: 81/80") }]);
  });

  it("books ElevenLabs characters until the quota, alerting at 80 %", async () => {
    const h = harness();
    await activeMandate(h);
    expect(await h.desk.reserveVoice(COMPANY, 23_000)).toEqual({ month: "2026-12", used: 23_000, limit: 30_000 });
    expect(h.comments).toHaveLength(0);
    await h.desk.reserveVoice(COMPANY, 1_000);
    expect(h.comments).toHaveLength(1);
    expect(h.comments[0]!.body).toContain("ElevenLabs characters: 24000/30000 (80 %)");
    await expect(h.desk.reserveVoice(COMPANY, 6_001)).rejects.toMatchObject({ code: "quota_exceeded" });
    h.advance(30);
    expect(await h.desk.reserveVoice(COMPANY, 6_001)).toMatchObject({ month: "2027-01", used: 6_001 });
  });

  it("uploads a Short from a video asset", async () => {
    const h = harness({
      secrets: { YOUTUBE_CLIENT_JSON: JSON.stringify({ installed: { client_id: "c", client_secret: "s" } }), YOUTUBE_REFRESH_TOKEN: "r" },
      responses: [ok({ access_token: "a" }), new Response(null, { status: 200, headers: { location: "https://upload.example/1" } }), ok({ id: "v1" })],
    });
    const draft = await h.desk.createMandate(COMPANY, { ...mandateInput, channels: ["youtube"], maxPerWeek: { youtube: 4 }, calibration: false });
    const submitted = await h.desk.submitMandate(COMPANY, draft.id, "issue-1");
    h.answer(submitted.validationInteractionId!, "accepted");
    const actor = { type: "board" as const, userId: "u1" };
    await expect(h.desk.publish(COMPANY, actor, { mandateId: draft.id, channel: "youtube", contentId: "s1", text: "t" })).rejects.toMatchObject({ code: "video_required" });
    const result = await h.desk.publish(COMPANY, actor, { mandateId: draft.id, channel: "youtube", contentId: "s1", text: "t", title: "Short", videoAssetId: "asset-1" });
    expect(result.published && result.publication.url).toBe("https://youtube.com/shorts/v1");
  });

  it("names a missing secret instead of posting", async () => {
    const h = harness();
    const mandate = await activeMandate(h);
    await expect(
      h.desk.publish(COMPANY, { type: "agent", agentId: AGENT }, { mandateId: mandate.id, channel: "bluesky", contentId: "c1", text: "x" }),
    ).rejects.toMatchObject({ code: "missing_secret", message: "Secret BLUESKY_HANDLE is missing from the company vault." });
  });

  it("keeps products used by a live mandate", async () => {
    const h = harness();
    await h.desk.createMandate(COMPANY, mandateInput);
    await expect(h.desk.saveSettings(COMPANY, { products: [], quotas: h.state().quotas })).rejects.toMatchObject({ code: "product_in_use" });
  });
});
