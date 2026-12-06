/**
 * The Sales page: sales and revenue per product and channel (Gumroad), the
 * month's quotas, the campaign mandates with their validation and
 * calibration, the latest publications, and the products and quotas settings.
 * Without the Gumroad token, the sales section says so instead of failing.
 */
import { useState } from "react";
import {
  api,
  Badge,
  Button,
  Checkbox,
  cn,
  Input,
  Label,
  relativeTime,
  Textarea,
  useQuery,
  useQueryClient,
  useSelectedCompany,
  useToast,
} from "@microvac/ui";
import { useT } from "./i18n.js";
import type { Mandate, Overview, Product, QuotaStatus, Settings } from "./types.js";

const CHANNELS = ["bluesky", "youtube"] as const;
const CALIBRATION_SIZE = 5;

const overviewKey = (companyId: string | null) => ["microvac-sales", companyId] as const;
const salesPath = (companyId: string) => `/companies/${companyId}/sales`;

type Translate = ReturnType<typeof useT>;

function money(cents: number, currency: string | null, language: string) {
  const amount = cents / 100;
  if (!currency) return amount.toFixed(2);
  try {
    return new Intl.NumberFormat(language, { style: "currency", currency: currency.toUpperCase() }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency.toUpperCase()}`;
  }
}

function channelLabel(t: Translate, channel: string) {
  return ["bluesky", "youtube", "direct"].includes(channel) ? t(`channel.${channel}`) : channel === "other" ? t("channel.other") : channel;
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function Section({ title, children, testId }: { title: string; children: React.ReactNode; testId: string }) {
  return (
    <section data-sales-section={testId} className="rounded-lg border border-border bg-card p-4">
      <h2 className="mb-3 text-sm font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  );
}

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-xs text-muted-foreground">
          {head.map((cell) => (
            <th key={cell} className="py-1 pr-3 font-medium">
              {cell}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index} className="border-t border-border">
            {row.map((cell, column) => (
              <td key={column} className={cn("py-1 pr-3", column > 0 && "tabular-nums")}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SalesSection({ overview, language }: { overview: Overview; language: string }) {
  const t = useT();
  const sales = overview.sales;
  if (sales.state === "unconfigured") {
    return (
      <Section title={t("sales.title")} testId="sales">
        <p className="text-sm text-muted-foreground">{t("sales.unconfigured")}</p>
      </Section>
    );
  }
  if (sales.state === "error") {
    return (
      <Section title={t("sales.title")} testId="sales">
        <p role="alert" className="text-sm text-destructive">
          {t("sales.error", { error: sales.message })}
        </p>
      </Section>
    );
  }
  const { summary } = sales;
  const fmt = (cents: number) => money(cents, summary.currency, language);
  if (summary.totals.sales === 0 && summary.totals.refunds === 0) {
    return (
      <Section title={t("sales.title")} testId="sales">
        <p className="text-sm text-muted-foreground">{t("sales.empty")}</p>
      </Section>
    );
  }
  return (
    <Section title={t("sales.title")} testId="sales">
      <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          [t("sales.sales"), String(summary.totals.sales)],
          [t("sales.net"), fmt(summary.totals.netCents)],
          [t("sales.gross"), fmt(summary.totals.grossCents)],
          [t("sales.refunds"), `${summary.totals.refunds} · ${fmt(summary.totals.refundedCents)}`],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">{t("sales.byProduct")}</h3>
          <Table
            head={[t("sales.product"), t("sales.sales"), t("sales.refunds"), t("sales.net")]}
            rows={summary.products.map((row) => [
              row.productId === null ? t("sales.otherProducts") : row.name,
              row.sales,
              row.refunds,
              fmt(row.netCents),
            ])}
          />
        </div>
        <div>
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">{t("sales.byChannel")}</h3>
          <Table
            head={[t("sales.channel"), t("sales.sales"), t("sales.refunds"), t("sales.net")]}
            rows={summary.channels.map((row) => [channelLabel(t, row.channel), row.sales, row.refunds, fmt(row.netCents)])}
          />
        </div>
      </div>
      {summary.campaigns.length > 0 ? (
        <div className="mt-4">
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">{t("sales.byCampaign")}</h3>
          <Table
            head={[t("sales.campaign"), t("sales.sales"), t("sales.refunds"), t("sales.net")]}
            rows={summary.campaigns.map((row) => [<code key="c" className="font-mono text-xs">{row.campaign}</code>, row.sales, row.refunds, fmt(row.netCents)])}
          />
        </div>
      ) : null}
    </Section>
  );
}

function QuotaBar({ label, status }: { label: string; status: QuotaStatus }) {
  const t = useT();
  const percent = Math.min(100, Math.round(status.ratio * 100));
  return (
    <div data-quota-level={status.level}>
      <div className="flex items-center justify-between text-sm">
        <span>{label}</span>
        <span className="tabular-nums text-muted-foreground">
          {status.used}/{status.limit} · {t(`quotas.level.${status.level}`)}
        </span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-muted" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
        <div
          className={cn("h-1.5 rounded-full", status.level === "ok" ? "bg-primary" : status.level === "alert" ? "bg-(--status-task-todo)" : "bg-destructive")}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function QuotasSection({ overview }: { overview: Overview }) {
  const t = useT();
  return (
    <Section title={t("quotas.title", { month: overview.quotas.month })} testId="quotas">
      <div className="grid gap-3 md:grid-cols-2">
        <QuotaBar label={t("quotas.elevenlabs")} status={overview.quotas.elevenlabs} />
        <QuotaBar label={t("quotas.agentRuns")} status={overview.quotas.agentRuns} />
      </div>
      {overview.quotas.settings.salesAgentId ? null : <p className="mt-2 text-xs text-muted-foreground">{t("quotas.noAgent")}</p>}
    </Section>
  );
}

function MandateRow({ mandate, products, onAction, busy }: { mandate: Mandate; products: Product[]; onAction: (path: string, body: unknown, done: string) => void; busy: boolean }) {
  const t = useT();
  const [issueId, setIssueId] = useState(mandate.issueId ?? "");
  const product = products.find((entry) => entry.id === mandate.productId);
  const count = (status: string) => mandate.verdicts.filter((verdict) => verdict.status === status).length;
  return (
    <li data-mandate={mandate.id} className="border-t border-border py-3 first:border-t-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{product?.name ?? mandate.productId}</span>
        <Badge variant={mandate.status === "active" ? "default" : "secondary"}>{t(`mandates.status.${mandate.status}`)}</Badge>
        <span className="text-xs text-muted-foreground">
          {mandate.channels.map((channel) => `${channelLabel(t, channel)} ≤ ${mandate.maxPerWeek[channel] ?? 0}`).join(" · ")}
        </span>
        <span className="text-xs text-muted-foreground">{t("mandates.published", { count: mandate.published })}</span>
        {mandate.calibration ? (
          <span className="text-xs text-muted-foreground">
            {t("mandates.calibrationProgress", { done: Math.min(mandate.published, mandate.calibrationSize), size: mandate.calibrationSize })} ·{" "}
            {t("mandates.verdicts", { approved: count("approved"), pending: count("pending"), rejected: count("rejected") })}
          </span>
        ) : null}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {mandate.target} — {mandate.offer}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {mandate.status === "draft" || mandate.status === "rejected" ? (
          <>
            <Input
              aria-label={t("mandates.issue")}
              placeholder={t("mandates.issue")}
              value={issueId}
              onChange={(event: { target: { value: string } }) => setIssueId(event.target.value)}
              className="h-8 max-w-xs font-mono text-xs"
            />
            <Button
              size="sm"
              disabled={busy || !issueId.trim()}
              onClick={() => onAction(`/mandates/${mandate.id}/submit`, { issueId: issueId.trim() }, t("mandates.submitted"))}
            >
              {t("mandates.submit")}
            </Button>
          </>
        ) : null}
        {mandate.status !== "ended" ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onAction(`/mandates/${mandate.id}/end`, {}, t("mandates.ended"))}>
            {t("mandates.end")}
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function NewMandateForm({ products, onCreate, busy }: { products: Product[]; onCreate: (body: unknown) => void; busy: boolean }) {
  const t = useT();
  const [productId, setProductId] = useState(products[0]?.id ?? "");
  const [target, setTarget] = useState("");
  const [offer, setOffer] = useState("");
  const [tone, setTone] = useState("");
  const [volume, setVolume] = useState<Record<string, number>>({ bluesky: 3, youtube: 3 });
  const [channels, setChannels] = useState<string[]>(["bluesky", "youtube"]);
  const [calibration, setCalibration] = useState(true);
  const valid = productId && target.trim() && offer.trim() && tone.trim() && channels.length > 0;
  return (
    <form
      data-sales-form="mandate"
      className="mt-4 grid gap-3 border-t border-border pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid) return;
        onCreate({
          productId,
          target: target.trim(),
          offer: offer.trim(),
          tone: tone.trim(),
          channels,
          maxPerWeek: Object.fromEntries(channels.map((channel) => [channel, volume[channel] ?? 0])),
          calibration,
        });
      }}
    >
      <h3 className="text-sm font-medium">{t("mandates.new")}</h3>
      <Label className="grid gap-1 text-sm">
        {t("mandates.product")}
        <select
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          value={productId}
          onChange={(event) => setProductId(event.target.value)}
        >
          {products.map((product) => (
            <option key={product.id} value={product.id}>
              {product.name}
            </option>
          ))}
        </select>
      </Label>
      {(
        [
          ["target", target, setTarget],
          ["offer", offer, setOffer],
          ["tone", tone, setTone],
        ] as const
      ).map(([key, value, set]) => (
        <Label key={key} className="grid gap-1 text-sm">
          {t(`mandates.${key}`)}
          <Textarea rows={2} name={key} value={value} onChange={(event: { target: { value: string } }) => set(event.target.value)} />
        </Label>
      ))}
      <fieldset className="grid gap-2">
        <legend className="text-sm">{t("mandates.channels")}</legend>
        {CHANNELS.map((channel) => (
          <div key={channel} className="flex items-center gap-2 text-sm">
            <Checkbox
              id={`sales-channel-${channel}`}
              checked={channels.includes(channel)}
              onCheckedChange={(checked: boolean) =>
                setChannels((current) => (checked ? [...current, channel] : current.filter((entry) => entry !== channel)))
              }
            />
            <label htmlFor={`sales-channel-${channel}`} className="w-32">
              {channelLabel(t, channel)}
            </label>
            <Input
              type="number"
              min={0}
              max={100}
              aria-label={`${channelLabel(t, channel)} / week`}
              value={volume[channel] ?? 0}
              onChange={(event: { target: { value: string } }) => setVolume((current) => ({ ...current, [channel]: Number(event.target.value) }))}
              className="h-8 w-20"
            />
          </div>
        ))}
      </fieldset>
      <div className="flex items-center gap-2 text-sm">
        <Checkbox id="sales-calibration" checked={calibration} onCheckedChange={(checked: boolean) => setCalibration(checked === true)} />
        <label htmlFor="sales-calibration">{t("mandates.calibration", { count: CALIBRATION_SIZE })}</label>
      </div>
      <p className="text-xs text-muted-foreground">{t("mandates.budget")}</p>
      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={busy || !valid}>
          {t("mandates.create")}
        </Button>
      </div>
    </form>
  );
}

function SettingsForm({ overview, onSave, busy }: { overview: Overview; onSave: (settings: Settings) => void; busy: boolean }) {
  const t = useT();
  const [products, setProducts] = useState<Product[]>(overview.products);
  const [quotas, setQuotas] = useState(overview.quotas.settings);
  const update = (index: number, patch: Partial<Product>) =>
    setProducts((current) => current.map((product, position) => (position === index ? { ...product, ...patch } : product)));
  const nullable = (value: string) => (value.trim() ? value.trim() : null);
  const fields: Array<[keyof Product, string]> = [
    ["name", "settings.name"],
    ["id", "settings.id"],
    ["gumroadProductId", "settings.gumroad"],
    ["goalId", "settings.goal"],
    ["pageUrl", "settings.page"],
    ["utmPrefix", "settings.utm"],
  ];
  return (
    <form
      data-sales-form="settings"
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSave({ products, quotas });
      }}
    >
      {products.map((product, index) => (
        <div key={index} data-sales-product={product.id} className="grid gap-2 rounded-md border border-border p-3 md:grid-cols-3">
          {fields.map(([field, label]) => (
            <Label key={field} className="grid gap-1 text-xs">
              {t(label)}
              <Input
                value={product[field] ?? ""}
                className={cn("h-8", field !== "name" && "font-mono text-xs")}
                onChange={(event: { target: { value: string } }) =>
                  update(index, { [field]: field === "gumroadProductId" || field === "goalId" ? nullable(event.target.value) : event.target.value })
                }
              />
            </Label>
          ))}
          <div className="flex items-end">
            <Button type="button" size="sm" variant="ghost" onClick={() => setProducts((current) => current.filter((_, position) => position !== index))}>
              {t("settings.remove")}
            </Button>
          </div>
        </div>
      ))}
      <div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setProducts((current) => [...current, { id: "", name: "", gumroadProductId: null, goalId: null, pageUrl: "https://", utmPrefix: "" }])}
        >
          {t("settings.addProduct")}
        </Button>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        {(
          [
            ["elevenlabsCharsPerMonth", "settings.elevenlabs"],
            ["agentRunsPerMonth", "settings.agentRuns"],
            ["alertRatio", "settings.alertRatio"],
          ] as const
        ).map(([field, label]) => (
          <Label key={field} className="grid gap-1 text-xs">
            {t(label)}
            <Input
              type="number"
              step={field === "alertRatio" ? 0.05 : 1}
              value={quotas[field]}
              className="h-8"
              onChange={(event: { target: { value: string } }) => setQuotas((current) => ({ ...current, [field]: Number(event.target.value) }))}
            />
          </Label>
        ))}
        <Label className="grid gap-1 text-xs">
          {t("settings.salesAgent")}
          <Input
            value={quotas.salesAgentId ?? ""}
            className="h-8 font-mono text-xs"
            onChange={(event: { target: { value: string } }) => setQuotas((current) => ({ ...current, salesAgentId: nullable(event.target.value) }))}
          />
        </Label>
      </div>
      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={busy}>
          {t("settings.save")}
        </Button>
      </div>
    </form>
  );
}

export function SalesPage() {
  const t = useT();
  const { companyId } = useSelectedCompany();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(false);
  const language = typeof document !== "undefined" ? document.documentElement.lang || "en" : "en";
  const query = useQuery<Overview>({
    queryKey: [...overviewKey(companyId), refresh],
    queryFn: () => api.get<Overview>(`${salesPath(companyId!)}${refresh ? "?refresh=1" : ""}`),
    enabled: Boolean(companyId),
  });

  if (!companyId) return <p className="p-6 text-sm text-muted-foreground">{t("page.selectCompany")}</p>;

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await action();
      toast({ title: done, tone: "success" });
      await queryClient.invalidateQueries({ queryKey: overviewKey(companyId) });
      await query.refetch();
    } catch (error) {
      toast({ title: t("error.title"), body: errorText(error), tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const overview = query.data;
  return (
    <div className="mx-auto grid max-w-5xl gap-4 p-4 md:p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t("page.title")}</h1>
        <Button size="sm" variant="outline" disabled={query.isPending} onClick={() => setRefresh((value) => !value)}>
          {t("page.refresh")}
        </Button>
      </header>
      {query.isPending && !overview ? <p className="text-sm text-muted-foreground">{t("page.loading")}</p> : null}
      {query.error && !overview ? (
        <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
          {t("page.loadError", { error: errorText(query.error) })}
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
            {t("page.retry")}
          </Button>
        </div>
      ) : null}
      {overview ? (
        <>
          <SalesSection overview={overview} language={language} />
          <QuotasSection overview={overview} />
          <Section title={t("mandates.title")} testId="mandates">
            {overview.mandates.length === 0 ? <p className="text-sm text-muted-foreground">{t("mandates.empty")}</p> : null}
            <ul>
              {overview.mandates.map((mandate) => (
                <MandateRow
                  key={mandate.id}
                  mandate={mandate}
                  products={overview.products}
                  busy={busy}
                  onAction={(path, body, done) => void run(() => api.post(`${salesPath(companyId)}${path}`, body), done)}
                />
              ))}
            </ul>
            <NewMandateForm
              products={overview.products}
              busy={busy}
              onCreate={(body) => void run(() => api.post(`${salesPath(companyId)}/mandates`, body), t("mandates.created"))}
            />
          </Section>
          <Section title={t("publications.title")} testId="publications">
            {overview.publications.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("publications.empty")}</p>
            ) : (
              <ul className="grid gap-1 text-sm">
                {overview.publications.map((publication) => (
                  <li key={publication.id} className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary">{channelLabel(t, publication.channel)}</Badge>
                    <a className="underline" href={publication.url} target="_blank" rel="noreferrer">
                      {publication.contentId}
                    </a>
                    <code className="font-mono text-xs text-muted-foreground">{publication.utm.campaign}</code>
                    <span className="text-xs text-muted-foreground">{relativeTime(publication.publishedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title={t("secrets.title")} testId="secrets">
            <ul className="grid gap-1 text-sm sm:grid-cols-2">
              {Object.entries(overview.secrets).map(([secretName, present]) => (
                <li key={secretName} className="flex items-center gap-2">
                  <code className="font-mono text-xs">{secretName}</code>
                  <span className={cn("text-xs", present ? "text-muted-foreground" : "text-destructive")}>
                    {present ? t("secrets.present") : t("secrets.missing")}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
          <Section title={t("settings.title")} testId="settings">
            <SettingsForm
              key={JSON.stringify([overview.products, overview.quotas.settings])}
              overview={overview}
              busy={busy}
              onSave={(settings) => void run(() => api.put(`${salesPath(companyId)}/settings`, settings), t("settings.saved"))}
            />
          </Section>
        </>
      ) : null}
    </div>
  );
}
