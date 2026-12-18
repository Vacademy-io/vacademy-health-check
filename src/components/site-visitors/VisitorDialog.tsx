import { useState, type ReactNode } from "react";
import { Check, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { SITE_STOPS, SITE_STOP_LABEL, isLead, sourceName, type VisitorDetail } from "@/lib/site-visitors";
import { deviceName, durationText, num, placeText, stopsRead, whenText, whoText } from "@/lib/site-visitors-format";
import { siteApiError, useDeleteSiteVisitor, useSiteVisitor } from "@/services/site-visitors-api";

const PLAIN_EMAIL = /^[a-z0-9._+-]+@[a-z0-9.-]+$/i;

/** One visitor's whole journey, with a way to delete the entry. */
export function VisitorDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  // Keep the last visitor on screen while the dialog fades out.
  const [shown, setShown] = useState(id);
  if (id && id !== shown) setShown(id);
  return (
    <Dialog open={!!id} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">{shown && <Journey key={shown} id={shown} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function Journey({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useSiteVisitor(id);
  const del = useDeleteSiteVisitor();
  const [confirming, setConfirming] = useState(false);
  const v = q.data;

  if (q.isLoading) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Visitor</DialogTitle>
          <DialogDescription>Loading the visit…</DialogDescription>
        </DialogHeader>
        <Skeleton className="h-64 w-full" />
      </>
    );
  }
  if (q.isError || !v) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Visitor</DialogTitle>
          <DialogDescription>{q.isError ? siteApiError(q.error) : "No such visitor. The entry may have been deleted."}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </>
    );
  }

  const s = v.snapshot;
  const lead = s.lead;
  const read = new Set<string>(s.stopsSeen);
  const furthest = v.maxStop >= 0 ? SITE_STOPS[Math.min(v.maxStop, SITE_STOPS.length - 1)] : null;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{lead?.name || "Visitor"}</DialogTitle>
        <DialogDescription>
          {whoText(v)} · last seen {whenText(v.lastAt)}
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-5 text-sm">
        {lead && (
          <Section title="Details they left">
            <Facts
              rows={[
                ["Name", lead.name],
                ["Phone", lead.phone && <a className="text-primary underline-offset-2 hover:underline" href={`tel:${lead.phone}`}>{lead.phone}</a>],
                // A visitor typed this. It is a link only when it is a plain address, so it cannot add a cc or a subject to the draft.
                ["Email", lead.email && (PLAIN_EMAIL.test(lead.email) ? <a className="break-all text-primary underline-offset-2 hover:underline" href={`mailto:${lead.email}`}>{lead.email}</a> : <span className="break-all">{lead.email}</span>)],
                ["Organisation", lead.organisation],
                ["Left on", lead.where],
              ]}
            />
            {!isLead(lead) && <p className="mt-1 text-xs text-muted-foreground">Not counted under “Left details”: that needs a name with a phone number or an email.</p>}
          </Section>
        )}

        <Section title="The walk">
          <ol className="flex flex-wrap gap-1.5">
            {SITE_STOPS.map((stop, i) => {
              const was = read.has(stop);
              return (
                <li key={stop} className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs", was ? "border-primary/40 bg-primary/10 font-medium" : "border-dashed text-muted-foreground")}>
                  {was ? <Check className="h-3 w-3" aria-hidden="true" /> : <span className="tabular-nums">{i + 1}</span>}
                  {SITE_STOP_LABEL[stop]}
                  <span className="sr-only">{was ? " (read)" : " (not read)"}</span>
                </li>
              );
            })}
          </ol>
          <p className="mt-2 text-xs text-muted-foreground">
            {furthest === null
              ? "They did not start the walk."
              : `Read ${stopsRead(v)} of ${SITE_STOPS.length} stops. Furthest: ${SITE_STOP_LABEL[furthest]}. ${v.finished ? "Finished the walk." : "Did not reach the end."}`}
          </p>
        </Section>

        <Section title="What they asked">
          {s.questions.length === 0 && s.asked.length === 0 ? (
            <p className="text-muted-foreground">They did not ask anything.</p>
          ) : (
            <div className="space-y-3">
              {s.questions.length > 0 && (
                <div>
                  <p className="mb-1 text-xs text-muted-foreground">Tapped ({num(s.questions.length)})</p>
                  <ul className="list-disc space-y-0.5 pl-5">
                    {s.questions.map((x) => (
                      <li key={x} className="break-words">{x}</li>
                    ))}
                  </ul>
                </div>
              )}
              {s.asked.length > 0 && (
                <div>
                  <p className="mb-1 text-xs text-muted-foreground">Typed in their own words ({num(s.asked.length)})</p>
                  <ul className="list-disc space-y-0.5 pl-5">
                    {s.asked.map((x) => (
                      <li key={x} className="break-words">“{x}”</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </Section>

        <Section title="How they arrived">
          <Facts
            rows={[
              ["Came from", sourceName(v.source)],
              ["Sent by", s.ref && <span className="break-all">{s.ref}</span>],
              ...campaignRows(s.utm),
              ["Page opened", s.page],
            ]}
          />
        </Section>

        <Section title="The visit">
          <Facts
            rows={[
              ["First seen", whenText(v.firstAt)],
              ["Last seen", whenText(v.lastAt)],
              ["Time on the page", s.ms > 0 ? durationText(s.ms) : null],
              ["Place", placeText(v) === "—" ? null : placeText(v)],
              ["Device", v.device ? deviceName(v.device) : null],
              ["Browser language", s.lang],
              ["Time zone", s.tz],
              ["Updates received", num(v.updates)],
            ]}
          />
        </Section>
      </div>

      {del.isError && <p className="text-sm text-red-600 dark:text-red-400">Couldn't delete the entry. {siteApiError(del.error)}</p>}
      <DialogFooter className="gap-2 sm:items-center sm:justify-between sm:space-x-0">
        {confirming ? (
          <>
            <p className="text-sm">Delete this visitor's entry for good? The counts on this page will go down.</p>
            <div className="flex shrink-0 justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirming(false)} disabled={del.isPending}>
                Keep it
              </Button>
              <Button variant="destructive" onClick={() => del.mutate(id, { onSuccess: onClose })} disabled={del.isPending}>
                {del.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
                Yes, delete
              </Button>
            </div>
          </>
        ) : (
          <>
            <Button variant="ghost" className="text-red-600 hover:text-red-700 dark:text-red-400" onClick={() => setConfirming(true)}>
              <Trash2 className="mr-2 h-4 w-4" />
              Delete this entry
            </Button>
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
          </>
        )}
      </DialogFooter>
    </>
  );
}

const CAMPAIGN_LABEL: Record<string, string> = {
  utm_source: "Campaign source",
  utm_medium: "Campaign medium",
  utm_campaign: "Campaign name",
  utm_term: "Search keyword",
  utm_content: "Ad or link",
  gclid: "Google Ads click",
  fbclid: "Meta Ads click",
};

/** The campaign tags on the link they followed, in plain words. Click ids are only ever "yes". */
function campaignRows(utm: VisitorDetail["snapshot"]["utm"]): [string, ReactNode][] {
  return Object.keys(CAMPAIGN_LABEL)
    .filter((k) => !!utm[k])
    .map((k) => [CAMPAIGN_LABEL[k], k === "gclid" || k === "fbclid" ? "Yes" : utm[k]]);
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** Label and value pairs; pairs with nothing to show are left out. */
function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const shown = rows.filter(([, value]) => value !== null && value !== undefined && value !== "" && value !== false);
  if (shown.length === 0) return <p className="text-muted-foreground">Nothing recorded.</p>;
  return (
    <dl className="grid grid-cols-[9.5rem_1fr] gap-x-3 gap-y-1">
      {shown.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
