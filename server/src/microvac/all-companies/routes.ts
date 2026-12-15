import { Router, type Request } from "express";
import type { Db } from "@paperclipai/db";
import { HttpError, badRequest } from "../../errors.js";
import { assertBoard, hasCompanyAccess } from "../../routes/authz.js";
import { companyService } from "../../services/companies.js";
import { createInternalGet, type InternalGet } from "./dispatch.js";
import { compareByTime, mergePage, uniqueById, type SortDir } from "./merge.js";

/** The fields of a company the aggregate needs. */
export interface AllCompaniesCompany {
  id: string;
  name: string;
  issuePrefix: string;
  status: string;
  logoUrl?: string | null;
}

export interface AllCompaniesRouteOptions {
  /** The API router holding the upstream per-company routes. */
  api: Router;
  listCompanies: () => Promise<AllCompaniesCompany[]>;
}

/** The upstream task list caps a page at 1000 rows; a window never reads past it. */
const MAX_WINDOW = 1000;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const DECISION_FEED_VIEWS = ["mine", "unassigned", "company"] as const;

/** List filters forwarded to each company's task list as they are. */
const FORWARDED_ISSUE_FILTERS = [
  "status",
  "displayStatus",
  "q",
  "view",
  "attention",
  "assigneeUserId",
  "assigneeAgentId",
  "touchedByUserId",
  "inboxArchive",
  "inboxArchivedByUserId",
  "unreadForUserId",
  "includeReadState",
  "includeBlockedBy",
  "includeRoutineExecutions",
  "includeAgentCreatedTasks",
  "includeParticipatedTasks",
  "includeLiveDescendantSummary",
  "originKind",
  "updatedBefore",
] as const;

type Row = { id: string; [key: string]: unknown };

function readInt(value: unknown, name: string, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (typeof value !== "string" || !Number.isInteger(parsed) || parsed < 0 || parsed > max) {
    throw badRequest(`${name} must be an integer from 0 to ${max}`);
  }
  return parsed;
}

/**
 * Instance-wide reads across the companies the person belongs to (ADR 0026,
 * listed in rules/company-scope-exceptions.mdc). Board people only: an agent
 * key never spans companies. Every company is read through its own upstream
 * route as the same person, so its company check and filters still apply, and
 * archived companies are left out as in the company menu.
 */
export function microvacAllCompaniesRoutes(options: AllCompaniesRouteOptions) {
  const router = Router();
  const get: InternalGet = createInternalGet(options.api);

  async function accessibleCompanies(req: Request) {
    assertBoard(req);
    const companies = await options.listCompanies();
    return companies.filter((company) => company.status !== "archived" && hasCompanyAccess(req, company.id));
  }

  /** Reads one path per company, in company order; one failure fails the whole read. */
  async function readEach<T>(req: Request, companies: AllCompaniesCompany[], pathFor: (company: AllCompaniesCompany) => string, pick: (body: unknown) => T): Promise<T[]> {
    const results: T[] = [];
    // One at a time: the upstream task list limits concurrent reads per person.
    for (const company of companies) {
      const response = await get(req, pathFor(company));
      if (response.status >= 400) {
        const status = [400, 429, 503].includes(response.status) ? response.status : 502;
        throw new HttpError(status, `Could not read company ${company.issuePrefix}`, { companyId: company.id, status: response.status });
      }
      results.push(pick(response.body));
    }
    return results;
  }

  const rows = (body: unknown): Row[] => (Array.isArray(body) ? (body as Row[]) : []);
  const itemsOf = (body: unknown): Row[] => rows((body as { items?: unknown } | null)?.items);

  router.get("/microvac/all-companies/issues", async (req, res) => {
    const companies = await accessibleCompanies(req);
    const limit = readInt(req.query.limit, "limit", DEFAULT_LIMIT, MAX_LIMIT) || DEFAULT_LIMIT;
    const offset = readInt(req.query.offset, "offset", 0, MAX_WINDOW);
    if (offset + limit + 1 > MAX_WINDOW) throw badRequest(`offset + limit must stay below ${MAX_WINDOW}`);
    const sortField = req.query.sortField === "created" ? "created" : "updated";
    const sortDir: SortDir = req.query.sortDir === "asc" ? "asc" : "desc";
    const query = new URLSearchParams();
    for (const name of FORWARDED_ISSUE_FILTERS) {
      const value = req.query[name];
      if (typeof value === "string" && value.length > 0) query.set(name, value);
    }
    query.set("sortField", sortField);
    query.set("sortDir", sortDir);
    query.set("limit", String(offset + limit + 1));
    query.set("offset", "0");
    const lists = await readEach(req, companies, (company) => `/companies/${company.id}/issues?${query}`, rows);
    res.json(mergePage(lists, compareByTime<Row>(sortField === "created" ? "createdAt" : "updatedAt", sortDir), offset, limit));
  });

  router.get("/microvac/all-companies/decisions", async (req, res) => {
    const companies = await accessibleCompanies(req);
    const limit = readInt(req.query.limit, "limit", MAX_LIMIT, MAX_LIMIT) || MAX_LIMIT;
    const offset = readInt(req.query.offset, "offset", 0, Number.MAX_SAFE_INTEGER);
    const byCompany: Row[][] = [];
    const failedCompanies: { id: string; name: string; issuePrefix: string }[] = [];
    const includeDismissed = req.query.includeDismissed === "true" ? "&includeDismissed=true" : "";
    for (const company of companies) {
      try {
        const lists: Row[] = [];
        for (const view of DECISION_FEED_VIEWS) {
          const response = await get(req, `/companies/${company.id}/attention?view=${view}&all=true${includeDismissed}`);
          if (response.status >= 400) throw new Error("Company attention read failed");
          lists.push(...itemsOf(response.body));
        }
        // A card can sit in more than one audience view; the first view wins.
        byCompany.push(uniqueById(lists.filter((row) => row.companyId === company.id).map((row) => ({
          ...row,
          companyName: company.name,
          companyIssuePrefix: company.issuePrefix,
          companyLogoUrl: company.logoUrl ?? null,
        }))));
      } catch {
        failedCompanies.push({ id: company.id, name: company.name, issuePrefix: company.issuePrefix });
      }
    }
    res.json({ ...mergePage(byCompany, compareByTime<Row>("activityAt", "desc"), offset, limit), failedCompanies });
  });

  router.get("/microvac/all-companies/blocked", async (req, res) => {
    const companies = await accessibleCompanies(req);
    const lists: Row[][] = [];
    lists.push(...await readEach(req, companies, (company) => `/companies/${company.id}/issues?blockReason=*&includeBlockedBy=true`, rows));
    lists.push(...await readEach(req, companies, (company) => `/companies/${company.id}/issues?status=blocked&includeBlockedBy=true`, rows));
    res.json({ items: lists.flat() });
  });

  router.get("/microvac/all-companies/sidebar-badges", async (req, res) => {
    const companies = await accessibleCompanies(req);
    const perCompany = await readEach(
      req,
      companies,
      (company) => `/companies/${company.id}/sidebar-badges`,
      (body) => body as { inbox?: number; approvals?: number; failedRuns?: number; joinRequests?: number; unreadIssueIds?: string[] },
    );
    const sum = (pick: (badges: (typeof perCompany)[number]) => number | undefined) =>
      perCompany.reduce((total, badges) => total + (pick(badges) ?? 0), 0);
    res.json({
      inbox: sum((badges) => badges.inbox),
      approvals: sum((badges) => badges.approvals),
      failedRuns: sum((badges) => badges.failedRuns),
      joinRequests: sum((badges) => badges.joinRequests),
      unreadIssueIds: perCompany.flatMap((badges) => badges.unreadIssueIds ?? []),
    });
  });

  router.get("/microvac/all-companies/goals", async (req, res) => {
    const companies = await accessibleCompanies(req);
    const lists = await readEach(req, companies, (company) => `/companies/${company.id}/goals`, rows);
    res.json({ items: lists.flat() });
  });

  router.get("/microvac/all-companies/dashboard", async (req, res) => {
    const companies = await accessibleCompanies(req);
    const summaries = await readEach(
      req,
      companies,
      (company) => `/companies/${company.id}/dashboard`,
      (body) => body as Record<string, unknown>,
    );
    res.json({ items: companies.map((company, index) => withCompanyMetadata(summaries[index], company)) });
  });

  // MON-1635: the home aggregation of every company, one block per company.
  router.get("/microvac/all-companies/home-dashboard", async (req, res) => {
    const companies = await accessibleCompanies(req);
    const groupBy = typeof req.query.groupBy === "string" ? req.query.groupBy : undefined;
    const since = typeof req.query.since === "string" ? req.query.since : undefined;
    const qs = new URLSearchParams();
    if (groupBy) qs.set("groupBy", groupBy);
    if (since) qs.set("since", since);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const summaries = await readEach(
      req,
      companies,
      (company) => `/companies/${company.id}/home-dashboard${suffix}`,
      (body) => body as Record<string, unknown>,
    );
    res.json({ items: companies.map((company, index) => withCompanyMetadata(summaries[index], company)) });
  });

  return router;
}

function withCompanyMetadata(body: Record<string, unknown>, company: AllCompaniesCompany) {
  return {
    ...body,
    companyName: company.name,
    companyIssuePrefix: company.issuePrefix,
    companyLogoUrl: company.logoUrl ?? null,
  };
}

/** Production wiring: the company directory comes from the company service. */
export function microvacAllCompaniesRoutesFor(db: Db, api: Router) {
  const companies = companyService(db);
  return microvacAllCompaniesRoutes({
    api,
    listCompanies: async () => (await companies.list()) as AllCompaniesCompany[],
  });
}