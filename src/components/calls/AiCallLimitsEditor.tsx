import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { errorDetail } from "@/lib/eval-api-pricing";
import {
  useCallLimits, useLane, useSetLaneLimit, useUpdateCallLimits,
} from "@/services/ai-queue-api";
import { DASH, num, stamp } from "./format";

/** "" or a whole number in range, else null (invalid). */
function parseWhole(raw: string, min: number, max: number): number | "" | null {
  const t = raw.trim();
  if (t === "") return "";
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= min && n <= max ? n : null;
}

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div className="space-y-3 rounded-md border p-4">
      <div>
        <div className="text-sm font-medium">{title}</div>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {children}
    </div>
  );
}

/** How many AI calls this institute may run at the same time (its lane in the call queue). */
function SimultaneousCalls({ instituteId, onSaved }: { instituteId: string; onSaved?: (msg: string) => void }) {
  const lane = useLane(instituteId);
  const save = useSetLaneLimit();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(lane.data?.maxConcurrent != null ? String(lane.data.maxConcurrent) : "");
  }, [lane.data?.maxConcurrent]);

  if (lane.isLoading) return <Skeleton className="h-28 w-full" />;
  if (lane.isError) {
    return <p className="text-sm text-red-600">Could not load the lane: {errorDetail(lane.error)}</p>;
  }

  const parsed = parseWhole(draft, 1, 500);
  const stored = lane.data?.maxConcurrent ?? null;
  const next = parsed === "" ? null : parsed;
  const changed = parsed !== null && next !== stored;

  const submit = async () => {
    if (parsed === null) return;
    setError(null);
    try {
      const v = await save.mutateAsync({ instituteId, maxConcurrent: next });
      onSaved?.(next == null
        ? `Simultaneous calls back to automatic (${num(v.effectiveMaxConcurrent)} now)`
        : `Simultaneous calls set to ${num(next)}`);
    } catch (e) {
      setError(errorDetail(e, "Failed to save"));
    }
  };

  return (
    <Section
      title="Simultaneous calls"
      hint="How many of this institute's AI calls may run at once. Leave blank for automatic: the fleet split evenly between institutes with calls waiting. A number here takes slots from every other institute."
    >
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <span>Enforced now: <b>{num(lane.data?.effectiveMaxConcurrent)}</b>{stored == null && <span className="ml-1 text-xs text-muted-foreground">automatic</span>}</span>
        <span className="text-muted-foreground">In flight {num(lane.data?.inFlight)} · queued {num(lane.data?.queued)}</span>
        {lane.data?.paused && <span className="text-amber-700">queue paused</span>}
      </div>
      <div className="flex items-end gap-2">
        <div className="space-y-1">
          <Label className="text-xs">Override (1–500)</Label>
          <Input className="w-32" inputMode="numeric" placeholder="automatic" value={draft}
                 onChange={(e) => setDraft(e.target.value)} />
        </div>
        <Button size="sm" disabled={!changed || save.isPending} onClick={submit}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
        {stored != null && (
          <Button size="sm" variant="ghost" disabled={save.isPending} onClick={() => setDraft("")}>
            Use automatic
          </Button>
        )}
      </div>
      {parsed === null && <p className="text-xs text-red-600">Enter a whole number from 1 to 500, or leave blank.</p>}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </Section>
  );
}

/** The institute-wide and per-lead daily caps, with what the last 24 hours used. */
function DailyLimits({ instituteId, onSaved }: { instituteId: string; onSaved?: (msg: string) => void }) {
  const limits = useCallLimits(instituteId);
  const save = useUpdateCallLimits();
  const [daily, setDaily] = useState("");
  const [perLead, setPerLead] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!limits.data) return;
    setDaily(limits.data.maxCallsPerDay > 0 ? String(limits.data.maxCallsPerDay) : "");
    setPerLead(String(limits.data.maxCallsPerDayPerLead));
  }, [limits.data?.maxCallsPerDay, limits.data?.maxCallsPerDayPerLead]); // eslint-disable-line react-hooks/exhaustive-deps

  if (limits.isLoading) return <Skeleton className="h-40 w-full" />;
  if (limits.isError || !limits.data) {
    return <p className="text-sm text-red-600">Could not load the daily limits: {errorDetail(limits.error)}</p>;
  }
  const d = limits.data;

  const dailyParsed = parseWhole(daily, 1, 100_000);
  const perLeadParsed = parseWhole(perLead, 1, 50);
  const dailyNext = dailyParsed === "" ? 0 : dailyParsed;
  const body: { maxCallsPerDay?: number; maxCallsPerDayPerLead?: number } = {};
  if (dailyNext !== null && dailyNext !== d.maxCallsPerDay) body.maxCallsPerDay = dailyNext;
  if (typeof perLeadParsed === "number" && perLeadParsed !== d.maxCallsPerDayPerLead) {
    body.maxCallsPerDayPerLead = perLeadParsed;
  }
  const valid = dailyParsed !== null && typeof perLeadParsed === "number";
  const changed = valid && Object.keys(body).length > 0;

  const cap = d.effectiveMaxCallsPerDay;
  const usedPct = cap > 0 ? Math.min(100, (d.placedLast24h / cap) * 100) : 0;

  const submit = async () => {
    setError(null);
    try {
      await save.mutateAsync({ instituteId, ...body });
      onSaved?.("Daily limits saved — they apply from the next call");
    } catch (e) {
      setError(errorDetail(e, "Failed to save"));
    }
  };

  return (
    <Section
      title="Daily limits"
      hint="Counted over the last 24 hours, not since midnight: calls made yesterday evening still count this morning. Every dial counts, unanswered and failed ones included."
    >
      <div className="space-y-1">
        <div className="flex items-baseline justify-between text-sm">
          <span>
            <b>{num(d.placedLast24h)}</b> of {cap > 0 ? num(cap) : "unlimited"} calls in the last 24h
            <span className="ml-1 text-xs text-muted-foreground">on {d.provider ?? DASH}</span>
          </span>
          {d.maxCallsPerDay === 0 && cap > 0 && (
            <span className="text-xs text-muted-foreground">server default</span>
          )}
        </div>
        <Progress value={usedPct} className={d.capReached ? "[&>div]:bg-red-500" : usedPct >= 80 ? "[&>div]:bg-amber-500" : ""} />
      </div>
      {d.capReached && (
        <div className="rounded-md border border-red-300 bg-red-50 p-2 text-xs text-red-800">
          <b>Limit reached.</b> Bulk and workflow calls are held
          {d.nextSlotFreesAt ? <> until about <b>{stamp(d.nextSlotFreesAt)}</b>, when the oldest calls leave the 24h window</> : null}.
          Raise the limit below to resume now.
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label className="text-xs">Calls per 24h, whole institute</Label>
          <Input className="w-40" inputMode="numeric" value={daily}
                 placeholder={`default (${num(d.serverDefaultMaxCallsPerDay)})`}
                 onChange={(e) => setDaily(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Calls per lead per day</Label>
          <Input className="w-28" inputMode="numeric" value={perLead}
                 onChange={(e) => setPerLead(e.target.value)} />
        </div>
        <Button size="sm" disabled={!changed || save.isPending} onClick={submit}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
      {dailyParsed === null && <p className="text-xs text-red-600">Calls per 24h: a whole number up to 100,000, or blank for the default.</p>}
      {perLeadParsed === null || perLeadParsed === "" ? (
        <p className="text-xs text-red-600">Calls per lead: a whole number from 1 to 50.</p>
      ) : null}
      {error && <p className="text-xs text-red-600">{error}</p>}
      <p className="text-xs text-muted-foreground">
        Only Vacademy staff can change the institute-wide number; institutes keep the per-lead one in their own AI calling settings.
      </p>
    </Section>
  );
}

/** Every AI-call limit Vacademy staff set for one institute. */
export function AiCallLimitsEditor({ instituteId, onSaved }: {
  instituteId: string;
  onSaved?: (msg: string) => void;
}) {
  return (
    <div className="space-y-4">
      <DailyLimits instituteId={instituteId} onSaved={onSaved} />
      <SimultaneousCalls instituteId={instituteId} onSaved={onSaved} />
    </div>
  );
}
