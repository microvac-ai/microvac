import { t as T } from "@/i18n";
/**
 * Prosumer copy for the Apps surface (PAP-10856).
 *
 * The P1a gallery manifest carries developer-flavoured taglines and credential
 * labels (e.g. "Connect Zapier-hosted MCP actions", "Zapier MCP token"). Those
 * strings would fail the vocabulary gate from PAP-10827 — no "MCP", "server",
 * "profile", "policy", "gateway", or "transport" anywhere on this surface. So
 * the UI never renders the raw manifest copy directly: it looks up plain copy
 * here, and `sanitizeProsumerCopy` is a final backstop for any free-text we do
 * surface (app names, fallback taglines).
 */

/** Words that must never appear in prosumer-facing copy on the Apps surface. */
const BANNED_WORDS = [
  "mcp",
  "server",
  "profile",
  "policy",
  "gateway",
  "transport",
  "stdio",
  "endpoint",
];

const BANNED_RE = new RegExp(`\\b(${BANNED_WORDS.join("|")})s?\\b`, "gi");

/**
 * Strip banned vocabulary from a free-text string as a last-resort backstop.
 * Prefer curated copy below; this only protects against manifest text we can't
 * fully control (e.g. a newly added gallery app with no curated entry yet).
 */
export function sanitizeProsumerCopy(text: string): string {
  return text
    .replace(BANNED_RE, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,])/g, "$1")
    .trim();
}

export interface AppCopy {
  /** Two short lines for the gallery card (M2). */
  tagline: string;
  /** Single line for the connect step header (M3b). */
  short: string;
}

/**
 * Curated prosumer copy keyed by gallery key. Taken from the M-series wires
 * (https://happy-grove-jzyc.here.now/). Apps without an entry fall back to a
 * generic, gate-safe line.
 */
const APP_COPY: Record<string, AppCopy> = {
  zapier: {
    get tagline() { return T("lib.appGalleryCopy.reach9000Apps"); },
    get short() { return T("lib.appGalleryCopy.reach9000Apps2"); },
  },
  github: {
    get tagline() { return T("lib.appGalleryCopy.readCodeAndPull"); },
    get short() { return T("lib.appGalleryCopy.readCodeAndPull"); },
  },
  slack: {
    get tagline() { return T("lib.appGalleryCopy.sendAndReadMessages"); },
    get short() { return T("lib.appGalleryCopy.sendAndReadMessages2"); },
  },
  notion: {
    get tagline() { return T("lib.appGalleryCopy.readAndUpdatePages"); },
    get short() { return T("lib.appGalleryCopy.readAndUpdatePages"); },
  },
  railway: {
    get tagline() { return T("lib.appGalleryCopy.inspectServicesReadLogs"); },
    get short() { return T("lib.appGalleryCopy.connectRailwayForDeployments"); },
  },
  posthog: {
    get tagline() { return T("lib.appGalleryCopy.exploreProductUsageErrors"); },
    get short() { return T("lib.appGalleryCopy.signInWithPosthog"); },
  },
  ditto: {
    get tagline() { return T("lib.appGalleryCopy.reuseApprovedProductCopy"); },
    get short() { return T("lib.appGalleryCopy.signInWithDitto"); },
  },
  circleback: {
    get tagline() { return T("lib.appGalleryCopy.searchMeetingNotesTranscripts"); },
    get short() { return T("lib.appGalleryCopy.signInWithCircleback"); },
  },
  gauge: {
    get tagline() { return T("lib.appGalleryCopy.trackYourBrandIn"); },
    get short() { return T("lib.appGalleryCopy.signInWithGauge"); },
  },
  neon: {
    get tagline() { return T("lib.appGalleryCopy.managePostgresProjectsBranches"); },
    get short() { return T("lib.appGalleryCopy.signInWithNeon"); },
  },
  superagent: {
    get tagline() { return T("lib.appGalleryCopy.reviewSecurityFindingsAnd"); },
    get short() { return T("lib.appGalleryCopy.connectWithASuperagent"); },
  },
  linear: {
    get tagline() { return T("lib.appGalleryCopy.createUpdateAndRead"); },
    get short() { return T("lib.appGalleryCopy.createUpdateAndRead"); },
  },
  "google-sheets": {
    get tagline() { return T("lib.appGalleryCopy.readAndUpdateSelected"); },
    get short() { return T("lib.appGalleryCopy.readSpreadsheetsOrUpdate"); },
  },
  gmail: {
    get tagline() { return T("lib.appGalleryCopy.readMailAndCreate"); },
    get short() { return T("lib.appGalleryCopy.readMailAndCreate"); },
  },
  "google-drive": {
    get tagline() { return T("lib.appGalleryCopy.findReadAndCreate"); },
    get short() { return T("lib.appGalleryCopy.findReadAndCreate"); },
  },
  "google-docs": {
    get tagline() { return T("lib.appGalleryCopy.readAndUpdateDocuments"); },
    get short() { return T("lib.appGalleryCopy.readAndUpdateDocuments"); },
  },
  "google-slides": {
    get tagline() { return T("lib.appGalleryCopy.readAndUpdatePresentations"); },
    get short() { return T("lib.appGalleryCopy.readAndUpdatePresentations"); },
  },
  "google-calendar": {
    get tagline() { return T("lib.appGalleryCopy.reviewCalendarsAndManage"); },
    get short() { return T("lib.appGalleryCopy.reviewCalendarsAndManage"); },
  },
  "google-chat": {
    get tagline() { return T("lib.appGalleryCopy.readConversationsAndSend"); },
    get short() { return T("lib.appGalleryCopy.readConversationsAndSend"); },
  },
  "google-people": {
    get tagline() { return T("lib.appGalleryCopy.lookUpContactsAnd"); },
    get short() { return T("lib.appGalleryCopy.lookUpContactsAnd"); },
  },
  "google-workspace-search": {
    get tagline() { return T("lib.appGalleryCopy.searchAcrossYourGoogle"); },
    get short() { return T("lib.appGalleryCopy.searchAcrossYourGoogle"); },
  },
  hubspot: {
    get tagline() { return T("lib.appGalleryCopy.lookUpContactsAnd2"); },
    get short() { return T("lib.appGalleryCopy.lookUpContactsAnd2"); },
  },
  intercom: {
    get tagline() { return T("lib.appGalleryCopy.readAndReplyTo"); },
    get short() { return T("lib.appGalleryCopy.readAndReplyTo"); },
  },
  figma: {
    get tagline() { return T("lib.appGalleryCopy.readFilesAndPost"); },
    get short() { return T("lib.appGalleryCopy.readFilesAndPost"); },
  },
  stripe: {
    get tagline() { return T("lib.appGalleryCopy.readCustomersInvoicesAnd"); },
    get short() { return T("lib.appGalleryCopy.readCustomersInvoicesAnd"); },
  },
  context7: {
    get tagline() { return T("lib.appGalleryCopy.lookUpUpTo"); },
    get short() { return T("lib.appGalleryCopy.lookUpUpTo"); },
  },
};

const GENERIC: AppCopy = {
  get tagline() { return T("lib.appGalleryCopy.giveYourAgentsAccess"); },
  get short() { return T("lib.appGalleryCopy.giveYourAgentsAccess"); },
};

/** Curated, gate-safe copy for a gallery app. */
export function appCopyFor(key: string, fallbackTagline?: string | null): AppCopy {
  const curated = APP_COPY[key];
  if (curated) return curated;
  if (fallbackTagline) {
    const cleaned = sanitizeProsumerCopy(fallbackTagline);
    if (cleaned) return { tagline: cleaned, short: cleaned };
  }
  return GENERIC;
}

/**
 * Label for a single credential field on the key-paste step (M3b). The raw
 * manifest label can contain banned vocab ("Zapier MCP token"), so for the
 * common single-field case we present "Your {App} key" per the wires; multi-
 * field apps fall back to a sanitized version of the manifest label.
 */
export function credentialFieldLabel(
  appName: string,
  rawLabel: string,
  fieldCount: number,
): string {
  if (/^Paste your\b/.test(rawLabel)) return sanitizeProsumerCopy(rawLabel);
  if (fieldCount <= 1) return T("lib.appGalleryCopy.yourAppnameKey", { appName });
  const cleaned = sanitizeProsumerCopy(rawLabel);
  return cleaned || T("lib.appGalleryCopy.yourAppnameKey", { appName });
}
