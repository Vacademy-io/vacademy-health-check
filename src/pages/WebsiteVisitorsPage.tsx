import { useState } from "react";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { Notice } from "@/components/site-visitors/Notice";
import { Funnel, HowFar, PerDay, WhatTheyAsked, WhereFrom, WhoCame } from "@/components/site-visitors/SummaryCards";
import { VisitorDialog } from "@/components/site-visitors/VisitorDialog";
import { VisitorsTable, type TableFilters } from "@/components/site-visitors/VisitorsTable";
import { SITE_QUERY_KEY, siteApiError, useSiteSummary } from "@/services/site-visitors-api";

const RANGES = [7, 30, 90] as const;
const SETUP_GUIDE = "docs/command-center/SITE_VISITORS_SETUP.md";

/**
 * Website visitors: what people did on the vacademy.io homepage. The homepage reports each visit
 * (who they said they are, how far they walked, what they asked, the details they left) to this
 * portal's own store; nothing here comes from or changes the platform backend.
 */
export default function WebsiteVisitorsPage() {
  const [days, setDays] = useState<number>(30);
  const [filters, setFilters] = useState<TableFilters>({ top: "", leadOnly: false, search: "", page: 0 });
  const [openId, setOpenId] = useState<string | null>(null);
  const qc = useQueryClient();
  const fetching = useIsFetching({ queryKey: SITE_QUERY_KEY }) > 0;
  const summary = useSiteSummary(days);
  const data = summary.data;

  const pickDays = (d: number) => {
    setDays(d);
    setFilters((f) => ({ ...f, page: 0 }));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Website visitors"
        description="Who opened the vacademy.io homepage, what they said they run, how far they walked and what they asked."
        actions={
          <>
            <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Period">
              {RANGES.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={days === d}
                  onClick={() => pickDays(d)}
                  className={cn("rounded px-3 py-1 text-xs font-medium", days === d ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent")}
                >
                  {d} days
                </button>
              ))}
            </div>
            <Button variant="outline" size="sm" onClick={() => void qc.invalidateQueries({ queryKey: SITE_QUERY_KEY })} disabled={fetching}>
              <RefreshCw className={cn("mr-2 h-4 w-4", fetching && "animate-spin")} />
              Refresh
            </Button>
          </>
        }
      />

      {summary.isLoading ? (
        <div className="space-y-6" aria-busy="true">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-32 w-full" />
            ))}
          </div>
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : summary.isError || !data ? (
        <Notice
          title="Couldn't load the website visitors"
          detail={summary.isError ? siteApiError(summary.error) : "The server sent nothing back."}
          action={
            <Button variant="outline" size="sm" onClick={() => void summary.refetch()}>
              Try again
            </Button>
          }
        />
      ) : !data.configured ? (
        <Notice title="The visitor store isn't connected yet" detail={`${data.message ?? "The homepage's visits have nowhere to be saved."} Setup guide: ${SETUP_GUIDE}`} />
      ) : (
        <>
          <Funnel totals={data.totals} />
          {data.totals.landed === 0 && (
            <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
              No visits were recorded in the last {data.days} days. A visit shows up here a few seconds after someone opens the homepage.
            </p>
          )}
          <div className="grid gap-6 xl:grid-cols-5">
            <div className="min-w-0 xl:col-span-3 [&>*]:h-full">
              <WhoCame summary={data} />
            </div>
            <div className="min-w-0 xl:col-span-2 [&>*]:h-full">
              <HowFar summary={data} />
            </div>
          </div>
          <PerDay summary={data} />
          <WhatTheyAsked summary={data} onOpen={setOpenId} />
          <WhereFrom summary={data} />
          <VisitorsTable days={days} filters={filters} onChange={setFilters} onOpen={setOpenId} />
          <p className="text-xs text-muted-foreground">
            Not counted: automated browsers, and people whose browser asks sites not to track them. No IP address is stored. How this works, the limits, and how to remove an entry: {SETUP_GUIDE}
          </p>
        </>
      )}

      <VisitorDialog id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}
