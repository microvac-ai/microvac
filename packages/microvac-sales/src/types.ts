/** The Sales API's answers, as the page reads them (`GET /companies/:id/sales`). */

export interface Product {
  id: string;
  name: string;
  gumroadProductId: string | null;
  goalId: string | null;
  pageUrl: string;
  utmPrefix: string;
}

export interface QuotaSettings {
  elevenlabsCharsPerMonth: number;
  agentRunsPerMonth: number;
  alertRatio: number;
  salesAgentId: string | null;
}

export interface QuotaStatus {
  used: number;
  limit: number;
  ratio: number;
  level: "ok" | "alert" | "exceeded";
}

export interface Verdict {
  contentId: string;
  contentHash: string;
  status: "pending" | "approved" | "rejected";
  interactionId: string | null;
}

export interface Mandate {
  id: string;
  productId: string;
  target: string;
  offer: string;
  tone: string;
  channels: string[];
  maxPerWeek: Record<string, number>;
  budgetEur: number;
  calibration: boolean;
  status: "draft" | "pending_validation" | "active" | "rejected" | "ended";
  issueId: string | null;
  validationInteractionId: string | null;
  verdicts: Verdict[];
  createdAt: string;
  activatedAt: string | null;
  endedAt: string | null;
  published: number;
  calibrationSize: number;
}

export interface Publication {
  id: string;
  mandateId: string;
  productId: string;
  channel: string;
  contentId: string;
  url: string;
  trackedUrl: string;
  utm: { source: string; medium: string; campaign: string; content: string };
  calibrated: boolean;
  publishedAt: string;
}

interface Row {
  sales: number;
  refunds: number;
  netCents: number;
}

export interface Summary {
  currency: string | null;
  totals: Row & { grossCents: number; refundedCents: number };
  products: Array<Row & { productId: string | null; name: string; grossCents: number; refundedCents: number }>;
  channels: Array<Row & { channel: string }>;
  campaigns: Array<Row & { campaign: string }>;
}

export interface Overview {
  products: Product[];
  quotas: { settings: QuotaSettings; month: string; elevenlabs: QuotaStatus; agentRuns: QuotaStatus };
  mandates: Mandate[];
  publications: Publication[];
  sales: { state: "unconfigured" } | { state: "error"; message: string } | { state: "ok"; summary: Summary };
  secrets: Record<string, boolean>;
}

export interface Settings {
  products: Product[];
  quotas: QuotaSettings;
}
