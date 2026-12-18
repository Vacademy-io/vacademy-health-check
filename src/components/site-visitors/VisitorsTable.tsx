import { Check } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { SearchInput } from "@/components/shared/SearchInput";
import { Pager } from "@/components/pm/Pager";
import { cn } from "@/lib/utils";
import { SITE_TOPS, SITE_TOP_LABEL, sourceName, sourceShort, type VisitorRow } from "@/lib/site-visitors";
import { countryName, deviceName, num, placeText, stopsText, whenText, whoSub, whoTop } from "@/lib/site-visitors-format";
import { VISITORS_PAGE_SIZE, siteApiError, useSiteVisitors } from "@/services/site-visitors-api";

export interface TableFilters {
  /** A segment, "none" (did not pick), "other", or "" for everyone. */
  top: string;
  leadOnly: boolean;
  search: string;
  page: number;
}

const TH = "whitespace-nowrap px-3 py-2 font-medium";
const TD = "px-3 py-2";
const count = (n: number) => <span className={cn(n === 0 && "text-muted-foreground/60")}>{num(n)}</span>;

/** Every visitor in the period, newest first. A row opens the whole journey. */
export function VisitorsTable({ days, filters, onChange, onOpen }: { days: number; filters: TableFilters; onChange: (f: TableFilters) => void; onOpen: (id: string) => void }) {
  const q = useSiteVisitors({ days, top: filters.top, leadOnly: filters.leadOnly, search: filters.search, page: filters.page, size: VISITORS_PAGE_SIZE });
  const items: VisitorRow[] = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const filtered = !!filters.top || filters.leadOnly || !!filters.search;
  // Any change of filter starts again from the first page.
  const set = (patch: Partial<TableFilters>) => onChange({ ...filters, page: 0, ...patch });

  return (
    <Card>
      <CardHeader className="gap-3 space-y-0 pb-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <CardTitle className="text-base">Visitors</CardTitle>
          <CardDescription>Newest first. Open a row to see the whole visit.</CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <select value={filters.top} onChange={(e) => set({ top: e.target.value })} className="h-9 rounded-md border bg-background px-2 text-sm" aria-label="Show visitors who run">
            <option value="">Everyone</option>
            {SITE_TOPS.map((t) => (
              <option key={t} value={t}>
                {SITE_TOP_LABEL[t]}
              </option>
            ))}
            <option value="other">Other</option>
            <option value="none">Did not pick</option>
          </select>
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" checked={filters.leadOnly} onChange={(e) => set({ leadOnly: e.target.checked })} className="h-4 w-4 rounded border-input accent-primary" />
            Left details only
          </label>
          <div className="w-full sm:w-72">
            <SearchInput value={filters.search} onChange={(search) => set({ search })} placeholder="Name, phone, email, city or question" />
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 p-0 pb-4">
        {q.isLoading ? (
          <div className="space-y-2 px-6">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-9 w-full" />
            ))}
          </div>
        ) : q.isError ? (
          <p className="px-6 text-sm text-red-600 dark:text-red-400">Couldn't load the visitors. {siteApiError(q.error)}</p>
        ) : items.length === 0 && total > 0 ? (
          // The page we were on has emptied (an entry was deleted, say).
          <p className="px-6 py-6 text-center text-sm text-muted-foreground">
            Nothing is left on this page.{" "}
            <button type="button" className="font-medium text-foreground underline underline-offset-2" onClick={() => onChange({ ...filters, page: Math.max(0, Math.ceil(total / VISITORS_PAGE_SIZE) - 1) })}>
              Go to the last page
            </button>
          </p>
        ) : items.length === 0 ? (
          <p className="px-6 py-6 text-center text-sm text-muted-foreground">{filtered ? "No visitor matches these filters." : `No visitors in the last ${days} days.`}</p>
        ) : (
          <div className={cn("overflow-x-auto", q.isPlaceholderData && "opacity-60")}>
            <table className="w-full min-w-[1040px] text-sm">
              <thead>
                <tr className="border-y text-left text-xs text-muted-foreground">
                  <th className={cn(TH, "pl-6")}>Last seen</th>
                  <th className={TH}>They run</th>
                  <th className={cn(TH, "text-right")}>Stops read</th>
                  <th className={cn(TH, "text-right")}>Tapped</th>
                  <th className={cn(TH, "text-right")}>Typed</th>
                  <th className={TH}>Details left</th>
                  <th className={TH}>Came from</th>
                  <th className={TH}>Country</th>
                  <th className={cn(TH, "pr-6")}>Device</th>
                </tr>
              </thead>
              <tbody>
                {items.map((v) => (
                  <tr key={v.id} onClick={() => onOpen(v.id)} className="cursor-pointer border-b align-top last:border-0 hover:bg-accent/40">
                    <td className={cn(TD, "whitespace-nowrap pl-6")}>
                      <button type="button" className="rounded-sm text-left font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Open the visit last seen ${whenText(v.lastAt)}`}>
                        {whenText(v.lastAt)}
                      </button>
                    </td>
                    <td className={cn(TD, !v.top && "text-muted-foreground")}>
                      <span className="block whitespace-nowrap">{whoTop(v)}</span>
                      {whoSub(v) && <span className="block whitespace-nowrap text-xs text-muted-foreground">{whoSub(v)}</span>}
                    </td>
                    <td className={cn(TD, "whitespace-nowrap text-right tabular-nums")}>
                      {v.finished && <Check className="mr-1 inline h-3.5 w-3.5 text-green-600" aria-label="Finished the walk" />}
                      <span className={cn(v.maxStop < 0 && "text-muted-foreground/60")}>{stopsText(v)}</span>
                    </td>
                    <td className={cn(TD, "text-right tabular-nums")}>{count(v.questions)}</td>
                    <td className={cn(TD, "text-right tabular-nums")}>{count(v.asked)}</td>
                    <td className={TD}>
                      {v.leadName || v.leadPhone || v.leadEmail ? (
                        <>
                          <span className="block max-w-[16rem] truncate font-medium" title={v.leadName ?? undefined}>
                            {v.leadName || "No name"}
                          </span>
                          <span className="block max-w-[16rem] truncate text-xs text-muted-foreground" title={[v.leadPhone, v.leadEmail].filter(Boolean).join(" · ") || undefined}>
                            {[v.leadPhone, v.leadEmail].filter(Boolean).join(" · ") || "No phone or email"}
                          </span>
                        </>
                      ) : (
                        <span className="text-muted-foreground/60">—</span>
                      )}
                    </td>
                    <td className={cn(TD, "max-w-[12rem] truncate")} title={sourceName(v.source)}>
                      {sourceShort(v.source)}
                    </td>
                    <td className={cn(TD, "whitespace-nowrap")} title={placeText(v)}>
                      {v.country ? countryName(v.country) : <span className="text-muted-foreground/60">—</span>}
                    </td>
                    <td className={cn(TD, "pr-6")}>{deviceName(v.device)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!q.isLoading && !q.isError && items.length > 0 && (
          <div className="px-5">
            <Pager page={filters.page} pages={Math.max(1, Math.ceil(total / VISITORS_PAGE_SIZE))} total={total} pageSize={VISITORS_PAGE_SIZE} setPage={(page) => onChange({ ...filters, page })} noun={total === 1 ? "visitor" : "visitors"} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
