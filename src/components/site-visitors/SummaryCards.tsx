import { Fragment, useMemo, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { SITE_STOP_LABEL, SITE_TOPS, SITE_TOP_LABEL, groupSegments, isKnownTop, share, sourceName, topName, topQuestions, type SiteSummary, type SiteTotals } from "@/lib/site-visitors";
import { countryName, dayText, deviceName, num, whenText } from "@/lib/site-visitors-format";

const TOOLTIP = { background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", fontSize: 12 };
const AXIS = { fontSize: 11 };
const TH = "px-2 py-2 text-right font-medium";
const TD = "px-2 py-2 text-right tabular-nums";

/** Six steps from opening the page to leaving details. Each says what its share is a share of. */
export function Funnel({ totals: t }: { totals: SiteTotals }) {
  const steps: { label: string; hint: string; value: number; of: number; ofWhat: string }[] = [
    { label: "Landed", hint: "Opened the homepage and stayed", value: t.landed, of: t.landed, ofWhat: "" },
    { label: "Picked who they are", hint: "Answered “What do you run?”", value: t.picked, of: t.landed, ofWhat: "of visitors" },
    { label: "Walked a stop", hint: "Stayed on at least one stop", value: t.walked, of: t.landed, ofWhat: "of visitors" },
    { label: "Finished the walk", hint: "Read the last stop, reached the end", value: t.finished, of: t.walked, ofWhat: "of those who walked" },
    { label: "Asked a question", hint: "Tapped or typed one", value: t.asked, of: t.landed, ofWhat: "of visitors" },
    { label: "Left details", hint: "Name with a phone or email", value: t.leads, of: t.landed, ofWhat: "of visitors" },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {steps.map((s, i) => (
        <Card key={s.label}>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">
              <span className="mr-1 tabular-nums text-muted-foreground/70">{i + 1}</span>
              {s.label}
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{num(s.value)}</p>
            <p className="text-xs text-muted-foreground">{i === 0 ? s.hint : `${share(s.value, s.of)} ${s.ofWhat}`}</p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <div className="h-full rounded-full bg-primary" style={{ width: t.landed > 0 ? `${Math.min(100, (s.value / t.landed) * 100)}%` : "0%" }} />
            </div>
            {i > 0 && <p className="mt-2 text-[11px] leading-tight text-muted-foreground/80">{s.hint}</p>}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/** Visitors by what they said they run, with the second answer underneath. */
export function WhoCame({ summary }: { summary: SiteSummary }) {
  const groups = useMemo(() => groupSegments(summary.segments), [summary.segments]);
  const { landed, picked } = summary.totals;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Who came</CardTitle>
        <CardDescription>What visitors said they run, from the two questions at the top of the homepage.</CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0">
        {groups.length === 0 ? (
          <p className="px-6 pb-6 text-sm text-muted-foreground">Nobody has picked yet in this period.</p>
        ) : (
          <table className="w-full min-w-[520px] text-sm">
            <thead>
              <tr className="border-y text-xs text-muted-foreground">
                <th className="px-4 py-2 text-left font-medium">They run</th>
                <th className={TH}>Visitors</th>
                <th className={TH}>Walked</th>
                <th className={TH}>Finished</th>
                <th className={TH}>Asked</th>
                <th className={cn(TH, "pr-4")}>Left details</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <Fragment key={g.key}>
                  <tr className="border-b bg-muted/30">
                    <td className="px-4 py-2 font-medium">
                      {g.name} <span className="ml-1 text-xs font-normal text-muted-foreground">{share(g.visitors, picked)} of those who picked</span>
                    </td>
                    <td className={cn(TD, "font-medium")}>{num(g.visitors)}</td>
                    <td className={cn(TD, "font-medium")}>{num(g.walked)}</td>
                    <td className={cn(TD, "font-medium")}>{num(g.finished)}</td>
                    <td className={cn(TD, "font-medium")}>{num(g.asked)}</td>
                    <td className={cn(TD, "pr-4 font-medium")}>{num(g.leads)}</td>
                  </tr>
                  {g.subs.map((s) => (
                    <tr key={`${g.key}/${s.key}`} className="border-b last:border-0">
                      <td className="py-2 pl-8 pr-4 text-muted-foreground">{s.name}</td>
                      <td className={TD}>{num(s.visitors)}</td>
                      <td className={TD}>{num(s.walked)}</td>
                      <td className={TD}>{num(s.finished)}</td>
                      <td className={TD}>{num(s.asked)}</td>
                      <td className={cn(TD, "pr-4")}>{num(s.leads)}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
              {landed - picked > 0 && (
                <tr className="border-t">
                  <td className="px-4 py-2 text-muted-foreground">Did not pick</td>
                  <td className={TD}>{num(landed - picked)}</td>
                  <td className={cn(TD, "pr-4 text-left text-xs text-muted-foreground")} colSpan={4}>
                    They saw the homepage in its general form.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

/** The eight stops of the walk: how many visitors got at least as far as each. */
export function HowFar({ summary }: { summary: SiteSummary }) {
  const walked = summary.totals.walked;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">How far they got</CardTitle>
        <CardDescription>The eight stops of the walk. Each bar counts everyone who read at least that far.</CardDescription>
      </CardHeader>
      <CardContent>
        {walked === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody has started the walk yet in this period.</p>
        ) : (
          <ol className="space-y-2.5">
            {summary.stops.map((s, i) => (
              <li key={s.id} className="grid grid-cols-[7rem_1fr_5.5rem] items-center gap-2 text-sm">
                <span>
                  <span className="inline-block w-3 text-xs tabular-nums text-muted-foreground">{i + 1}</span> {SITE_STOP_LABEL[s.id]}
                </span>
                <span className="h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (s.reached / walked) * 100)}%` }} />
                </span>
                <span className="text-right tabular-nums">
                  {num(s.reached)} <span className="text-xs text-muted-foreground">{share(s.reached, walked)}</span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

/** Visits per day, in the viewer's own calendar days. */
export function PerDay({ summary }: { summary: SiteSummary }) {
  if (summary.byDay.length < 2) return null;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Day by day</CardTitle>
        <CardDescription>A returning visitor is counted once, on the day of their latest visit.</CardDescription>
      </CardHeader>
      <CardContent>
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={summary.byDay}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
            <XAxis dataKey="day" tick={AXIS} tickFormatter={dayText} stroke="hsl(var(--muted-foreground))" />
            <YAxis tick={AXIS} stroke="hsl(var(--muted-foreground))" allowDecimals={false} />
            <Tooltip contentStyle={TOOLTIP} labelFormatter={(v) => dayText(String(v))} />
            <Legend itemSorter={null} />
            <Line type="monotone" dataKey="landed" name="Visitors" stroke="hsl(var(--chart-1))" strokeWidth={2} dot={false} />
            <Line type="monotone" dataKey="picked" name="Picked who they are" stroke="hsl(var(--chart-2))" strokeWidth={2} dot={false} />
            <Line type="monotone" dataKey="leads" name="Left details" stroke="hsl(var(--chart-4))" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}

/** Questions tapped most (per segment) and questions typed in the visitor's own words. */
export function WhatTheyAsked({ summary, onOpen }: { summary: SiteSummary; onOpen: (id: string) => void }) {
  const [top, setTop] = useState("");
  const tapped = useMemo(() => topQuestions(summary.questions, top), [summary.questions, top]);
  const hasOther = summary.questions.some((q) => !!q.top && !isKnownTop(q.top));
  const hasNone = summary.questions.some((q) => !q.top);
  const most = tapped[0]?.n ?? 0;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">What they asked</CardTitle>
        <CardDescription>The questions beside the walk. A tap shows a ready answer; a typed question goes to the guide.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 lg:grid-cols-2">
        <div className="min-w-0">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-sm font-medium">Tapped most</p>
            <select value={top} onChange={(e) => setTop(e.target.value)} className="h-8 rounded-md border bg-background px-2 text-xs" aria-label="Show questions from">
              <option value="">Everyone</option>
              {SITE_TOPS.map((t) => (
                <option key={t} value={t}>
                  {SITE_TOP_LABEL[t]}
                </option>
              ))}
              {hasOther && <option value="other">Other</option>}
              {hasNone && <option value="none">Did not pick</option>}
            </select>
          </div>
          {tapped.length === 0 ? (
            <p className="text-sm text-muted-foreground">{top ? "Nobody in this group has tapped a question in this period." : "Nobody has tapped a question in this period."}</p>
          ) : (
            <ol className="space-y-1.5">
              {tapped.map((q) => (
                <li key={q.q} className="relative overflow-hidden rounded-md border px-3 py-2 text-sm">
                  <span className="absolute inset-y-0 left-0 bg-primary/10" style={{ width: most > 0 ? `${(q.n / most) * 100}%` : "0%" }} aria-hidden="true" />
                  <span className="relative flex items-start justify-between gap-3">
                    <span className="min-w-0 break-words">{q.q}</span>
                    <span className="shrink-0 font-medium tabular-nums">{num(q.n)}</span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
        <div className="min-w-0">
          <p className="mb-2 flex h-8 items-center text-sm font-medium">Typed in their own words</p>
          {summary.typed.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nobody has typed a question in this period.</p>
          ) : (
            <ul className="max-h-[26rem] space-y-1.5 overflow-y-auto pr-1">
              {summary.typed.map((q, i) => (
                <li key={`${q.id}-${i}`}>
                  <button type="button" onClick={() => onOpen(q.id)} className="w-full rounded-md border px-3 py-2 text-left text-sm hover:bg-accent/40">
                    <span className="block break-words">“{q.q}”</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {q.top ? [topName(q.top) === "Other" ? q.topLabel || q.top : topName(q.top), q.subLabel || q.sub].filter(Boolean).join(" → ") : "Did not pick"} · {whenText(q.at)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function MiniTable({ title, head, rows, empty }: { title: string; head: [string, string, string?]; rows: [string, number, number?][]; empty: string }) {
  return (
    <div className="min-w-0">
      <p className="mb-1 text-sm font-medium">{title}</p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th className="py-1.5 text-left font-medium">{head[0]}</th>
              <th className="py-1.5 pl-2 text-right font-medium">{head[1]}</th>
              {head[2] && <th className="py-1.5 pl-2 text-right font-medium">{head[2]}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, a, b]) => (
              <tr key={name} className="border-b last:border-0">
                <td className="max-w-[14rem] truncate py-1.5" title={name}>
                  {name}
                </td>
                <td className="py-1.5 pl-2 text-right tabular-nums">{num(a)}</td>
                {head[2] && <td className="py-1.5 pl-2 text-right tabular-nums">{num(b ?? 0)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Sources, devices and countries. */
export function WhereFrom({ summary }: { summary: SiteSummary }) {
  const none = "Nothing recorded in this period.";
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Where they came from</CardTitle>
        <CardDescription>The source is the campaign tag on the link when there is one, otherwise the site that sent them.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 md:grid-cols-3">
        <MiniTable title="Source" head={["Came from", "Visitors", "Left details"]} rows={summary.sources.map((s) => [sourceName(s.source), s.visitors, s.leads])} empty={none} />
        <MiniTable title="Device" head={["Used a", "Visitors"]} rows={summary.devices.map((d) => [deviceName(d.device), d.visitors])} empty={none} />
        <div className="min-w-0 space-y-3">
          <MiniTable title="Country" head={["Country", "Visitors", "Left details"]} rows={summary.countries.map((c) => [countryName(c.country), c.visitors, c.leads])} empty={none} />
          {summary.cities.length > 0 && (
            <p className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Cities: </span>
              {summary.cities.map((c) => `${c.city} ${num(c.visitors)}`).join(" · ")}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
