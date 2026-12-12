/**
 * A stand-in for Microvac UI in tests: the surface `src/microvac-ui.d.ts`
 * declares, with plain elements and a controllable task list.
 */
import { createElement, useEffect, useRef, useState, type ReactNode } from "react";
import type { AssigneeValue, BlockedTask, BlockReason } from "../src/types.js";

type Listener = () => void;
type Filters = { status?: string; blockReason?: string | readonly string[]; includeBlockedBy?: boolean };

export const fake = {
  tasks: [] as BlockedTask[],
  allCompaniesTasks: [] as BlockedTask[],
  calls: [] as unknown[][],
  toasts: [] as { title: string; body?: string; tone?: string }[],
  retryOutcome: { started: true, message: null as string | null },
  failNext: null as string | null,
  daneelAgentId: null as string | null,
  listeners: new Set<Listener>(),
  reset() {
    this.tasks = [];
    this.allCompaniesTasks = [];
    this.calls = [];
    this.toasts = [];
    this.retryOutcome = { started: true, message: null };
    this.failNext = null;
    this.daneelAgentId = null;
  },
  publish(tasks: BlockedTask[]) {
    this.tasks = tasks;
    for (const listener of this.listeners) listener();
  },
};

function maybeFail(action: string) {
  if (fake.failNext === action) {
    fake.failNext = null;
    throw new Error(`${action} refused`);
  }
}

export const api = {
  async get(path: string) {
    fake.calls.push(["get", path]);
    if (path.startsWith("/microvac/all-companies/blocked")) return { items: fake.allCompaniesTasks };
    return { agent: fake.daneelAgentId ? { id: fake.daneelAgentId } : null };
  },
};

export const version = "1.5.0";
export function requireVersion() {}

/** Runs the query function synchronously enough for tests: resolved data after one tick. */
export function useQuery<T>(options: { queryKey: readonly unknown[]; queryFn: () => Promise<T>; enabled?: boolean }) {
  const [state, setState] = useState<{ data?: T; error: unknown; isPending: boolean }>({ error: null, isPending: true });
  const [tick, setTick] = useState(0);
  const queryFn = useRef(options.queryFn);
  queryFn.current = options.queryFn;
  useEffect(() => {
    const listener = () => setTick((value) => value + 1);
    fake.listeners.add(listener);
    return () => void fake.listeners.delete(listener);
  }, []);
  useEffect(() => {
    if (options.enabled === false) return;
    let live = true;
    queryFn.current().then(
      (data) => live && setState({ data, error: null, isPending: false }),
      (error) => live && setState({ error, isPending: false }),
    );
    return () => void (live = false);
  }, [tick, options.enabled]);
  return { ...state, refetch: async () => setTick((value) => value + 1) };
}
export function useQueryClient() {
  return { invalidateQueries: async () => void fake.publish(fake.tasks) };
}
export function useSelectedCompany() {
  return { companyId: "c1", company: { issuePrefix: "MON" } };
}
export function useToast() {
  return (input: { title: string; body?: string; tone?: string }) => void fake.toasts.push(input);
}

export const tasks = {
  async list(companyId: string, filters: Filters = {}) {
    fake.calls.push(["list", companyId, filters]);
    return fake.tasks.filter((task) =>
      filters.blockReason ? Boolean(task.blockReason) : filters.status ? filters.status.split(",").includes(task.status) : true,
    );
  },
  async update(id: string, patch: Record<string, unknown>) {
    fake.calls.push(["update", id, patch]);
    maybeFail("update");
    fake.tasks = fake.tasks.map((task) => (task.id === id ? { ...task, ...patch } : task));
    return {};
  },
  async create(companyId: string, data: Record<string, unknown>) {
    fake.calls.push(["create", companyId, data]);
    maybeFail("create");
    return { id: "sub-1", identifier: "MON-99" };
  },
  async retry(task: BlockedTask) {
    fake.calls.push(["retry", task.id]);
    maybeFail("retry");
    return fake.retryOutcome;
  },
};

const LABELS: Record<string, string> = { agent_failed: "Agent failed", blocked_by_child: "Blocked by a subtask" };
export const blockReasons = {
  label: (reasonId: string, fallback?: string) => LABELS[reasonId] ?? fallback ?? reasonId,
  description: (reason: BlockReason) => [LABELS[reason.id] ?? reason.label, reason.detail?.identifier, reason.detail?.text].filter(Boolean).join(" — "),
};

type Props = { children?: ReactNode } & Record<string, unknown>;
export const Link = ({ to, children, ...rest }: Props) => createElement("a", { href: to, ...rest }, children);
export const Button = ({ variant: _variant, size: _size, children, ...rest }: Props) => createElement("button", rest, children);
export const Badge = ({ variant: _variant, children, ...rest }: Props) => createElement("span", rest, children);
export function cn(...classes: unknown[]) {
  return classes.filter(Boolean).join(" ");
}
export function relativeTime() {
  return "2h ago";
}

/** A select of fixed assignees, enough to drive `onChange`. */
export function AssigneePicker({ value, onChange, disabled }: { value: AssigneeValue; onChange: (next: AssigneeValue) => void; disabled?: boolean }) {
  return createElement(
    "select",
    {
      "data-testid": "assignee",
      disabled,
      value: value.assigneeAgentId ?? value.assigneeUserId ?? "",
      onChange: (event: { target: { value: string } }) =>
        onChange(event.target.value === "me" ? { assigneeAgentId: null, assigneeUserId: "me" } : { assigneeAgentId: event.target.value || null, assigneeUserId: null }),
    },
    createElement("option", { value: "" }, "No assignee"),
    createElement("option", { value: "agent-1" }, "Hermes"),
    createElement("option", { value: "agent-2" }, "Codex"),
    createElement("option", { value: "me" }, "Me"),
  );
}

export const StatusIcon = ({ status }: { status: string }) => createElement("svg", {
  role: "img",
  "aria-label": status === "blocked" ? "Blocked" : status,
});

const icon = () => createElement("svg");
export const icons = { LockOpen: icon, MessageSquareWarning: icon, OctagonAlert: icon, RotateCcw: icon, UserRoundPen: icon };

/** Microvac UI 1.5 translation, English only: what the host gives when the UI is in English. */
type Messages = { [key: string]: string | Messages };
function lookup(bundle: Messages | undefined, key: string): string | undefined {
  let node: string | Messages | undefined = bundle;
  for (const part of key.split(".")) node = node && typeof node === "object" ? node[part] : undefined;
  return typeof node === "string" ? node : undefined;
}
function translate(bundle: Messages | undefined, key: string, values: Record<string, unknown> = {}): string {
  const plural = typeof values.count === "number" ? lookup(bundle, `${key}_${values.count === 1 ? "one" : "other"}`) : undefined;
  const message = plural ?? lookup(bundle, key);
  if (message === undefined) return key;
  return message.replace(/{{\s*([A-Za-z0-9_]+)\s*}}/g, (_, name: string) => String(values[name] ?? ""));
}
const bundles = new Map<string, Messages>();
export const i18n = {
  register(namespace: string, messages: Record<string, Messages>) {
    bundles.set(namespace, messages.en!);
    return (key: string, values?: Record<string, unknown>) => translate(messages.en, key, values);
  },
  useTranslation(namespace: string) {
    return { t: (key: string, values?: Record<string, unknown>) => translate(bundles.get(namespace), key, values), language: "en" };
  },
  language: () => "en",
};
