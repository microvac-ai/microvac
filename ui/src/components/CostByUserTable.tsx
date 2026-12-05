import type { CostByUserReport } from "@paperclipai/shared";
import { CostAmount } from "./CostAmount";
import { Identity } from "./Identity";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { formatTokens } from "../lib/utils";
import { t as T } from "@/i18n";

export function CostByUserTable({ report }: { report: CostByUserReport }) {
  return (
    <Card className="min-w-0 max-w-full gap-3 py-4">
      <CardHeader className="gap-0 px-5">
        <CardTitle className="text-base">{T("components.CostByUserTable.byUser")}</CardTitle>
      </CardHeader>
      <CardContent className="min-w-0 px-5">
        <div className="max-w-full overflow-x-auto">
          <table aria-label={T("components.CostByUserTable.costsByUser")} className="w-full text-sm">
            <thead className="text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="py-2 pr-4 text-left font-medium">{T("components.CostByUserTable.user")}</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">{T("components.CostByUserTable.runs")}</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">{T("components.CostByUserTable.input")}</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">{T("components.CostByUserTable.output")}</th>
                <th scope="col" className="py-2 pl-4 text-right font-medium">{T("components.CostByUserTable.cost")}</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.length === 0 && (
                <tr><td colSpan={5} className="py-3 text-muted-foreground">{T("components.CostByUserTable.noUserAttributedCosts")}</td></tr>
              )}
              {report.rows.map(row => (
                <tr key={row.userId ?? "unattributed"} className="border-b border-border last:border-0">
                  <th scope="row" className="py-3 pr-4 text-left font-normal">
                    {row.userId ? <Identity name={row.userName ?? "Unknown user"} avatarUrl={row.userImage} /> : T("components.CostByUserTable.unattributed")}
                  </th>
                  <td className="px-4 py-3 text-right tabular-nums">{row.runCount.toLocaleString()}</td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatTokens(row.inputTokens + row.cachedInputTokens)}
                    {row.cachedInputTokens > 0 && <div className="whitespace-nowrap text-xs text-muted-foreground">{formatTokens(row.cachedInputTokens)} {T("components.CostByUserTable.w.cached")}</div>}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{formatTokens(row.outputTokens)}</td>
                  <td className="py-3 pl-4 text-right tabular-nums">
                    <CostAmount costCents={row.costCents} eventCount={row.eventCount} estimatedEventCount={row.estimatedEventCount} unpricedEventCount={row.unpricedEventCount} />
                    {row.unpricedEventCount > 0 && <div className="whitespace-nowrap text-xs text-muted-foreground">{row.unpricedEventCount} {T("components.CostByUserTable.w.unpriced")} {row.unpricedEventCount === 1 ? "charge" : "charges"}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {report.rows.some(row => row.userId === null) && (
          <p className="mt-3 text-xs text-muted-foreground">{T("components.CostByUserTable.unattributedCostsHaveNo")}</p>
        )}
      </CardContent>
    </Card>
  );
}
