import { createElement, lazy, useEffect } from "react";
import * as ReactQuery from "@tanstack/react-query";
import * as Router from "@/lib/router";
import { api, ApiError } from "@/api/client";
import { classifyError, describeError } from "@/api/errors";
import { Badge } from "@/components/ui/badge";
import { MarkdownBody } from "@/components/MarkdownBody";
import { invalidateInteractionRecordViews } from "@/lib/attention-record-views";
import { CompanyPatternIcon } from "@/components/CompanyPatternIcon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable-panels";
import { SelectPopover, type SelectPopoverOption } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { PageSkeleton } from "@/components/PageSkeleton";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { EmptyState } from "@/components/EmptyState";
import { useOptionalCompany } from "@/context/CompanyContext";
import { useOptionalToastActions } from "@/context/ToastContext";
import { useOptionalBreadcrumbs } from "@/context/BreadcrumbContext";
import { useResolvedViewerId } from "@/hooks/useResolvedViewerId";
import { queryKeys } from "@/lib/queryKeys";
import { cn, relativeTime } from "@/lib/utils";
import { copyTextToClipboard } from "@/lib/clipboard";
import { cards } from "./cards";
import { decisions } from "./decisions";
import { Bot, Calendar, CalendarClock, Check, ChevronRight, FileText, Hand, LayoutDashboard, LockOpen, MessageSquareWarning, OctagonAlert, Pencil, RotateCcw, Target, UserRoundPen, X } from "lucide-react";
import { blockReasonDescription, blockReasonLabel } from "../block-reasons/BlockReasonBadge";
import { AssigneePicker } from "./AssigneePicker";
import { StatusIcon } from "@/components/StatusIcon";
import { tasks } from "./tasks";
import { MICROVAC_UI_VERSION, requireVersion, satisfies } from "./version";
import { useHostBridge } from "../kernel/host-bridge";
import { pluginI18n } from "./i18n";
import { useAgentRunWatchCore } from "@/plugins/bridge";

/**
 * Microvac UI (ADR 0010): what a client plugin builds its pages from. Client
 * plugin bundles `require("@microvac/ui")` and receive this object; they never
 * import the host's source files, so upstream may move them freely as long as
 * this facade keeps its shape. Its version follows SemVer
 * (`MICROVAC_UI_VERSION`): removing or changing an export is a major bump.
 */

// Upstream components are loaded on first use, so Microvac UI adds nothing to the page's first load.
const WhatNeedsMe = lazy(() => import("@/pages/WhatNeedsMe").then((module) => ({ default: module.WhatNeedsMe })));
const Dashboard = lazy(() => import("@/pages/Dashboard").then((module) => ({ default: module.Dashboard })));
const HomePage = lazy(() => import("@/microvac/home/HomePage").then((module) => ({ default: module.HomePage })));
const AllCompaniesHomePage = lazy(() =>
  import("@/microvac/home/AllCompaniesHomePage").then((module) => ({ default: module.AllCompaniesHomePage })),
);
const Publications = lazy(() => import("@/pages/Publications").then((module) => ({ default: module.Publications })));
const Planning = lazy(() => import("@/pages/Planning").then((module) => ({ default: module.Planning })));
const IssueThreadInteractionCard = lazy(() =>
  import("@/components/IssueThreadInteractionCard").then((module) => ({ default: module.IssueThreadInteractionCard })),
);
const AttentionInteractionResolver = lazy(() =>
  import("@/components/AttentionInteractionResolver").then((module) => ({ default: module.AttentionInteractionResolver })),
);

/** The selected company, or `null` outside the company tree. */
function useSelectedCompany() {
  const bridge = useHostBridge();
  const company = useOptionalCompany() ?? bridge?.company ?? null;
  return {
    companyId: company?.selectedCompanyId ?? null,
    company: company?.selectedCompany ?? null,
  };
}

/** The signed-in board user's id, `null` while unknown. */
function useViewerId(): string | null {
  const client = ReactQuery.useQueryClient();
  return useResolvedViewerId({ client }).userId ?? null;
}

/**
 * Watches the live run of an issue (since 1.7.0, ADR 0023 / MON-1233):
 * resolves whether the issue has an active execution run, and streams its
 * output through the same live channel the host's native transcripts use
 * (no new transport, no polling). `connected` flips to `false`, and
 * `accessLost`/`issueFound` report why, the moment the viewer loses access to
 * the issue or the run ends; disabling (or unmounting) releases the
 * subscription.
 */
function useAgentRunWatch(
  issueId: string | null | undefined,
  options?: { companyId?: string; enabled?: boolean },
) {
  const { companyId: selectedCompanyId } = useSelectedCompany();
  const companyId = options?.companyId ?? selectedCompanyId ?? undefined;
  return useAgentRunWatchCore(issueId, companyId, options?.enabled !== false);
}

/** One entry of the board's top bar trail; `href` is a board path (`/floorplan`), company prefix added by the host. */
interface PluginBreadcrumb {
  label: string;
  href?: string;
}

/**
 * Sets the board's top bar trail for a plugin page (1.12, MON-1914), so a
 * full-screen page needs no bar of its own for its title and way back. Does
 * nothing outside a breadcrumb provider.
 */
function useBreadcrumbs(crumbs: readonly PluginBreadcrumb[]) {
  const context = useOptionalBreadcrumbs();
  const setBreadcrumbs = context?.setBreadcrumbs;
  const key = JSON.stringify(crumbs.map(({ label, href }) => [label, href ?? null]));
  useEffect(() => {
    if (!setBreadcrumbs) return;
    setBreadcrumbs((JSON.parse(key) as [string, string | null][]).map(([label, href]) => (href ? { label, href } : { label })));
  }, [setBreadcrumbs, key]);
}

/** Shows a toast when the page has a toast provider; does nothing otherwise. */
function useToast() {
  const bridge = useHostBridge();
  const actions = useOptionalToastActions() ?? bridge?.toast ?? null;
  return (input: { title: string; body?: string; tone?: "info" | "success" | "warn" | "error" }) => {
    actions?.pushToast(input);
  };
}

/**
 * A company's identity on an All companies row or card (1.8, ADR 0026): its
 * icon (or pattern fallback) and task prefix, e.g. "MON". Plugins render
 * this instead of a plain name badge so a native page matches the host's own
 * All companies lists pixel for pixel.
 */
function CompanyChip({
  name,
  issuePrefix,
  logoUrl,
  className,
}: {
  name: string | null | undefined;
  issuePrefix: string | null | undefined;
  logoUrl?: string | null;
  className?: string;
}) {
  if (!issuePrefix) return null;
  return createElement(
    "span",
    {
      "data-company-chip": issuePrefix,
      title: name ?? issuePrefix,
      className: cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-md border border-border bg-muted/40 pl-0.5 pr-1.5 text-(length:--text-nano) font-medium tabular-nums text-muted-foreground",
        className,
      ),
    },
    createElement(CompanyPatternIcon, { companyName: name ?? issuePrefix, logoUrl, className: "size-4 rounded-sm text-[8px]" }),
    issuePrefix,
  );
}

export const microvacUi = Object.freeze({
  version: MICROVAC_UI_VERSION,
  requireVersion,
  satisfies,

  /** Data access: the board API client and the page's query client (one cache with the host). */
  api,
  ApiError,
  queryKeys,
  /** Invalidates every host view of a record after a direct write (1.11, ADR 0019 / MON-1853). */
  invalidateInteractionRecordViews,
  useQuery: ReactQuery.useQuery,
  useQueries: ReactQuery.useQueries,
  useMutation: ReactQuery.useMutation,
  useQueryClient: ReactQuery.useQueryClient,
  useSelectedCompany,
  useViewerId,
  useToast,
  /** Sets the board's top bar trail (since 1.12.0, MON-1914). */
  useBreadcrumbs,
  /** Watches an issue's live agent run output (since 1.7.0, ADR 0023 / MON-1233). */
  useAgentRunWatch,
  /** Tasks: list (with block reasons), update, create, retry the last run (1.2). */
  tasks,
  /** Block reason labels and one-line descriptions, as the task rows show them (1.2). */
  blockReasons: Object.freeze({ label: blockReasonLabel, description: blockReasonDescription }),

  /** Navigation inside the board, company prefix included. */
  Link: Router.Link,
  useNavigate: Router.useNavigate,
  useLocation: Router.useLocation,
  useSearchParams: Router.useSearchParams,

  /** Base components and helpers, styled with the host's tokens. */
  Button,
  Badge,
  MarkdownBody,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  /** Form, tab and fold components (1.4). */
  Input,
  Textarea,
  Checkbox,
  Label,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
  /** A labelled popover select, and a split/resizable pane layout (1.16). */
  SelectPopover,
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
  cn,
  relativeTime,
  /** Copies text to the clipboard, with the execCommand fallback the host itself uses (1.16). */
  copyTextToClipboard,
  /** The upstream assignee selector: the company's agents, "Me", "No assignee" (1.2). */
  AssigneePicker,
  /** Accessible task status glyph used by native-plugin task lists. */
  StatusIcon,
  /** A company's icon + task prefix on an All companies row or card (1.8). */
  CompanyChip,
  /**
   * A query's loading/stale/error presentation, the standard read-error copy
   * with a Retry button, and an empty-collection placeholder with an action
   * (1.16): the same three surfaces every host page already renders a
   * `useQuery` result through.
   */
  PageSkeleton,
  useQueryView,
  QueryErrorState,
  EmptyState,
  /** Error classification and user-facing copy, shared by every query/mutation surface (1.16). */
  classifyError,
  describeError,
  /** Icons of the host's icon set (1.2; `Bot`, `ChevronRight`, `Hand` and `Target` since 1.15; `CalendarClock`, `Check`, `Pencil`, `X` since 1.16). */
  icons: Object.freeze({
    LayoutDashboard, LockOpen, MessageSquareWarning, OctagonAlert, RotateCcw, UserRoundPen,
    FileText, Calendar, Bot, ChevronRight, Hand, Target, CalendarClock, Check, Pencil, X,
  }),

  /**
   * Translation (1.5, ADR 0020): `register(namespace, { en, fr })` returns the
   * plugin's `t`; `useTranslation(namespace)` re-renders on a language change.
   */
  i18n: pluginI18n,

  /** Decisions (since 1.1.0): attention feed, snooze, and an answer form per kind of decision. */
  decisions,

  /**
   * Plugin cards (since 1.3.0, ADR 0015): the card body registry
   * (`register`, `lookup`, `useRenderer`), the answer call and the host frame.
   * Since 1.11.0 (ADR 0019 / MON-1853), also `registerKind`/`lookupKind`/
   * `useKindRenderer`, keyed by `interaction.kind` for a first-class kind a
   * plugin owns outside the generic `plugin_card` shape.
   */
  cards,

  /**
   * Upstream pages and cards, wrapped untouched: `classic` plugins show them as
   * they are; `native` ones reach the upstream answer forms through the card's
   * own props (`presentationVariant`, `onSubmitInteractionAnswers`, ...).
   */
  upstream: Object.freeze({
    DecisionsPage: WhatNeedsMe,
    InteractionCard: IssueThreadInteractionCard,
    AttentionInteractionResolver,
    /** The classic Dashboard page (1.10), given to the `dashboard` plugin (MON-1634). */
    Dashboard,
    /** The macro overview home page, and its All companies block (1.11), given to the `home` plugin (MON-1843, ADR 0040). Since 1.14 both take a `SubjectsView` (ADR 0047), which gets `blockedTasks` since 1.15. */
    HomePage,
    AllCompaniesHomePage,
    /** The Publications page (1.11), given to the `publications` plugin (MON-1835). */
    Publications,
    /** The Planification page (1.13, MON-2118), given to the `publications` plugin's `planning` slot. */
    Planning,
  }),
});

export type MicrovacUi = typeof microvacUi;
