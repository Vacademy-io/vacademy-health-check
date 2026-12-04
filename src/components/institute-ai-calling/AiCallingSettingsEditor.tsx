import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Toggle } from "@/components/shared/Toggle";
import { AiCallLimitsEditor } from "@/components/calls/AiCallLimitsEditor";
import { errorDetail } from "@/lib/eval-api-pricing";
import { useAiCallingSettings, useUpdateAiCallingSettings } from "@/services/ai-queue-api";

interface Shift { start: string; end: string }
interface Campaign { campaignId: string; name: string; direction: string; provider?: string; [k: string]: unknown }

/**
 * Every field this editor owns. The two daily caps are not here: the Limits tab edits them
 * through their own validated endpoint, so there is one place for each number.
 */
interface Settings {
  enabled: boolean;
  showInLeadList: boolean;
  provider: string;
  defaultCampaignId: string;
  campaigns: Campaign[];
  connectThresholdSec: number;
  engagedCallerWords: number;
  maxRetries: number;
  retryGapMinutes: number;
  recheckMinutes: number;
  callingShifts: Shift[];
  timezone: string;
  assignOnDispositions: string[];
  stopOnDispositions: string[];
  customDispositions: string[];
  tierOnDispositions: Record<string, string>;
  dispositionStatusMap: Record<string, string>;
  assignmentMode: string;
  assignExhaustedToHuman: boolean;
  reassignQualifiedToPool: boolean;
  inboundLeadCapture: { enabled: boolean; [k: string]: unknown };
}

/** The server's defaults (AiCallingSettingsPojo), which also seed the admin dashboard's page. */
const DEFAULTS: Settings = {
  enabled: false,
  showInLeadList: false,
  provider: "AAVTAAR",
  defaultCampaignId: "",
  campaigns: [],
  connectThresholdSec: 20,
  engagedCallerWords: 40,
  maxRetries: 3,
  retryGapMinutes: 120,
  recheckMinutes: 30,
  callingShifts: [{ start: "09:00", end: "21:00" }],
  timezone: "Asia/Kolkata",
  assignOnDispositions: ["Interested", "Likely_Interested"],
  stopOnDispositions: ["Not_Interested"],
  customDispositions: [],
  tierOnDispositions: {},
  dispositionStatusMap: {},
  assignmentMode: "ROUND_ROBIN",
  assignExhaustedToHuman: true,
  reassignQualifiedToPool: false,
  inboundLeadCapture: { enabled: false },
};

const KEYS = Object.keys(DEFAULTS) as (keyof Settings)[];

const ASSIGNMENT_LABEL: Record<string, string> = {
  ROUND_ROBIN: "Round robin",
  TIME_BASED: "Time based (counsellor shifts)",
  MANUAL: "Manual",
};

const TIMEZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Australia/Sydney", "Australia/Melbourne",
  "Europe/London", "America/New_York", "UTC"];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Stored data over the defaults, shaped as the call paths read it. */
function toSettings(stored: Record<string, unknown>): Settings {
  const s = { ...DEFAULTS, ...stored } as Settings;
  for (const k of ["campaigns", "assignOnDispositions", "stopOnDispositions", "customDispositions"] as const) {
    if (!Array.isArray(s[k])) (s as unknown as Record<string, unknown>)[k] = [...(DEFAULTS[k] as unknown[])];
  }
  if (!isObj(s.tierOnDispositions)) s.tierOnDispositions = {};
  if (!isObj(s.dispositionStatusMap)) s.dispositionStatusMap = {};
  if (!isObj(s.inboundLeadCapture)) s.inboundLeadCapture = { enabled: false };
  // Older settings kept one window; the call paths read it as a single shift.
  const shifts = stored.callingShifts;
  if (!Array.isArray(shifts) || shifts.length === 0) {
    s.callingShifts = [{
      start: typeof stored.windowStart === "string" ? stored.windowStart : "09:00",
      end: typeof stored.windowEnd === "string" ? stored.windowEnd : "21:00",
    }];
  }
  if (s.defaultCampaignId == null) s.defaultCampaignId = "";
  return s;
}

/** Fields whose value differs from what was loaded: the only ones sent. */
function diff(base: Settings, draft: Settings): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of KEYS) {
    if (JSON.stringify(base[k]) !== JSON.stringify(draft[k])) out[k] = draft[k];
  }
  return out;
}

/** Upper-case alphanumerics, as the server matches outcome keys (AiCallOutcomeProcessor). */
const normKey = (s: string) => s.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
const findKey = (map: Record<string, string>, disposition: string) =>
  Object.keys(map).find((k) => normKey(k) === normKey(disposition));
const withValue = (map: Record<string, string>, disposition: string, value: string) => {
  const out = Object.fromEntries(Object.entries(map).filter(([k]) => normKey(k) !== normKey(disposition)));
  if (value.trim()) out[disposition] = value.trim();
  return out;
};

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-b py-3 last:border-0 sm:grid-cols-[16rem_1fr] sm:items-center sm:gap-4">
      <div>
        <div className="text-sm font-medium">{label}</div>
        {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
      </div>
      <div>{children}</div>
    </div>
  );
}

function NumberInput({ value, onChange, min, max }: {
  value: number; onChange: (n: number) => void; min: number; max: number;
}) {
  return (
    <Input type="number" className="w-32" min={min} max={max} value={Number.isFinite(value) ? value : ""}
           onChange={(e) => onChange(e.target.value === "" ? NaN : Number(e.target.value))} />
  );
}

const selectCls = "h-9 rounded-md border bg-background px-2 text-sm";

export function AiCallingSettingsEditor({ instituteId, onSaved }: {
  instituteId: string;
  onSaved?: (msg: string) => void;
}) {
  const query = useAiCallingSettings(instituteId);
  const save = useUpdateAiCallingSettings();
  const base = useMemo(() => toSettings(query.data?.data ?? {}), [query.data]);
  const [draft, setDraft] = useState<Settings>(base);
  const [newDisposition, setNewDisposition] = useState("");
  const [error, setError] = useState<string | null>(null);

  // A fresh read (first load, or after a save) replaces the form.
  useEffect(() => { setDraft(base); }, [base]);

  if (query.isLoading) return <Skeleton className="h-96 w-full" />;
  if (query.isError || !query.data) {
    return <p className="text-sm text-red-600">Could not load the AI calling settings: {errorDetail(query.error)}</p>;
  }

  const view = query.data;
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const changes = diff(base, draft);
  const changed = Object.keys(changes);
  const badNumber = changed.some((k) => typeof changes[k] === "number" && !Number.isFinite(changes[k] as number));

  const submit = async () => {
    setError(null);
    try {
      await save.mutateAsync({ instituteId, changes });
      onSaved?.(`Saved ${changed.length} setting${changed.length === 1 ? "" : "s"}`);
    } catch (e) {
      setError(errorDetail(e, "Failed to save"));
    }
  };

  const providers = Array.from(new Set([...view.providers, draft.provider].filter(Boolean)));
  const dispositions = Array.from(new Set([...view.builtInDispositions, ...draft.customDispositions]));
  const actionOf = (d: string) =>
    draft.assignOnDispositions.includes(d) ? "assign" : draft.stopOnDispositions.includes(d) ? "stop" : "retry";
  const setAction = (d: string, a: string) => setDraft((s) => ({
    ...s,
    assignOnDispositions: a === "assign" ? [...s.assignOnDispositions.filter((x) => x !== d), d] : s.assignOnDispositions.filter((x) => x !== d),
    stopOnDispositions: a === "stop" ? [...s.stopOnDispositions.filter((x) => x !== d), d] : s.stopOnDispositions.filter((x) => x !== d),
  }));
  const campaignIds = draft.campaigns.map((c) => c.campaignId).filter(Boolean);
  const setCampaign = (i: number, patch: Partial<Campaign>) =>
    set("campaigns", draft.campaigns.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  return (
    <div className="space-y-4">
      <Tabs defaultValue="general">
        <TabsList className="flex-wrap">
          <TabsTrigger value="general">General</TabsTrigger>
          <TabsTrigger value="agents">Agents ({draft.campaigns.length})</TabsTrigger>
          <TabsTrigger value="retries">Retries &amp; hours</TabsTrigger>
          <TabsTrigger value="outcomes">Outcomes</TabsTrigger>
          <TabsTrigger value="assignment">Assignment</TabsTrigger>
          <TabsTrigger value="limits">Limits</TabsTrigger>
          <TabsTrigger value="raw">Stored JSON</TabsTrigger>
        </TabsList>

        {/* ---- on/off, provider, default agent ---- */}
        <TabsContent value="general" className="rounded-md border px-4">
          <Row label="AI calling" hint="Master switch. Off: no AI call is placed for this institute.">
            <Toggle checked={draft.enabled} onChange={(v) => set("enabled", v)} label="AI calling enabled" />
          </Row>
          <Row label="AI call button in lead lists" hint="Only hides the manual button; workflows keep calling.">
            <Toggle checked={draft.showInLeadList} onChange={(v) => set("showInLeadList", v)} label="Show in lead list" />
          </Row>
          <Row label="Provider" hint="Which AI voice provider places the calls.">
            <select className={selectCls} value={draft.provider} onChange={(e) => set("provider", e.target.value)}>
              {providers.map((p) => <option key={p} value={p}>{p}{view.providers.includes(p) ? "" : " (not available)"}</option>)}
            </select>
          </Row>
          <Row label="Default agent" hint="Used when a call does not name one.">
            <select className={selectCls} value={draft.defaultCampaignId}
                    onChange={(e) => set("defaultCampaignId", e.target.value)}>
              <option value="">None</option>
              {Array.from(new Set([...campaignIds, draft.defaultCampaignId].filter(Boolean))).map((id) => {
                const c = draft.campaigns.find((x) => x.campaignId === id);
                return <option key={id} value={id}>{c?.name ? `${c.name} — ${id}` : id}</option>;
              })}
            </select>
          </Row>
          <Row label="Connected after (seconds)" hint="A shorter call counts as not connected and is retried.">
            <NumberInput value={draft.connectThresholdSec} min={0} max={600} onChange={(n) => set("connectThresholdSec", n)} />
          </Row>
          <Row label="Engaged caller words" hint="Words the lead must say for the call to count as a real conversation.">
            <NumberInput value={draft.engagedCallerWords} min={0} max={1000} onChange={(n) => set("engagedCallerWords", n)} />
          </Row>
          <Row label="Capture unknown inbound callers" hint="Create a lead when the AI line answers a number that is not one.">
            <Toggle checked={!!draft.inboundLeadCapture.enabled}
                    onChange={(v) => set("inboundLeadCapture", { ...draft.inboundLeadCapture, enabled: v })}
                    label="Inbound lead capture" />
          </Row>
        </TabsContent>

        {/* ---- the campaign registry ---- */}
        <TabsContent value="agents" className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Each agent is a provider campaign id. Inbound ids classify calls to the AI line. Vacademy AI agents are
            created in the institute's agent builder, which adds their rows here — editing a row does not change the agent.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Campaign id</TableHead>
                <TableHead>Direction</TableHead>
                <TableHead>Provider</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {draft.campaigns.map((c, i) => (
                <TableRow key={i}>
                  <TableCell><Input value={c.name ?? ""} onChange={(e) => setCampaign(i, { name: e.target.value })} /></TableCell>
                  <TableCell><Input className="font-mono text-xs" value={c.campaignId ?? ""} onChange={(e) => setCampaign(i, { campaignId: e.target.value })} /></TableCell>
                  <TableCell>
                    <select className={selectCls} value={c.direction || "OUTBOUND"} onChange={(e) => setCampaign(i, { direction: e.target.value })}>
                      <option value="OUTBOUND">Outbound</option>
                      <option value="INBOUND">Inbound</option>
                    </select>
                  </TableCell>
                  <TableCell>
                    <select className={selectCls} value={c.provider ?? ""} onChange={(e) => setCampaign(i, { provider: e.target.value })}>
                      <option value="">Any</option>
                      {Array.from(new Set([...view.providers, c.provider].filter(Boolean) as string[])).map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button size="sm" variant="ghost" onClick={() => set("campaigns", draft.campaigns.filter((_, j) => j !== i))}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {draft.campaigns.length === 0 && (
                <TableRow><TableCell colSpan={5} className="py-6 text-center text-muted-foreground">No agents.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
          <Button size="sm" variant="outline"
                  onClick={() => set("campaigns", [...draft.campaigns, { campaignId: "", name: "", direction: "OUTBOUND", provider: draft.provider }])}>
            <Plus className="mr-1 h-4 w-4" /> Add agent
          </Button>
        </TabsContent>

        {/* ---- retry policy and calling hours ---- */}
        <TabsContent value="retries" className="rounded-md border px-4">
          <Row label="Retries" hint="Attempts after the first before the lead goes to a human.">
            <NumberInput value={draft.maxRetries} min={0} max={20} onChange={(n) => set("maxRetries", n)} />
          </Row>
          <Row label="Retry gap (minutes)" hint="Wait before re-dialling a lead who did not answer.">
            <NumberInput value={draft.retryGapMinutes} min={1} max={10080} onChange={(n) => set("retryGapMinutes", n)} />
          </Row>
          <Row label="Re-check (minutes)" hint="Wait before re-checking a lead held for being outside hours or at a cap.">
            <NumberInput value={draft.recheckMinutes} min={1} max={1440} onChange={(n) => set("recheckMinutes", n)} />
          </Row>
          <Row label="Timezone" hint="Calling hours are read in this zone.">
            <Input className="w-60" list="ai-calling-timezones" value={draft.timezone} onChange={(e) => set("timezone", e.target.value)} />
            <datalist id="ai-calling-timezones">{TIMEZONES.map((z) => <option key={z} value={z} />)}</datalist>
          </Row>
          <Row label="Calling hours" hint="The bot only dials inside these shifts.">
            <div className="space-y-2">
              {draft.callingShifts.map((s, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input type="time" className="w-32" value={s.start}
                         onChange={(e) => set("callingShifts", draft.callingShifts.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} />
                  <span className="text-xs text-muted-foreground">to</span>
                  <Input type="time" className="w-32" value={s.end}
                         onChange={(e) => set("callingShifts", draft.callingShifts.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} />
                  <Button size="sm" variant="ghost" disabled={draft.callingShifts.length <= 1}
                          onClick={() => set("callingShifts", draft.callingShifts.filter((_, j) => j !== i))}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <Button size="sm" variant="outline"
                      onClick={() => set("callingShifts", [...draft.callingShifts, { start: "09:00", end: "18:00" }])}>
                <Plus className="mr-1 h-4 w-4" /> Add shift
              </Button>
            </div>
          </Row>
        </TabsContent>

        {/* ---- what each call outcome does ---- */}
        <TabsContent value="outcomes" className="space-y-3">
          <p className="text-xs text-muted-foreground">
            What happens after an AI call ends with each outcome. <b>Retry</b> dials again until retries run out, then a human takes it.
            Tier and lead status are optional; blank leaves them unchanged.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Outcome</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Set tier</TableHead>
                <TableHead>Set lead status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {dispositions.map((d) => {
                const custom = !view.builtInDispositions.includes(d);
                const tierKey = findKey(draft.tierOnDispositions, d);
                const statusKey = findKey(draft.dispositionStatusMap, d);
                return (
                  <TableRow key={d}>
                    <TableCell className="text-sm">
                      {d.replace(/_/g, " ")}
                      {custom && <span className="ml-1 text-[10px] text-muted-foreground">custom</span>}
                    </TableCell>
                    <TableCell>
                      <select className={selectCls} value={actionOf(d)} onChange={(e) => setAction(d, e.target.value)}>
                        <option value="assign">Assign to a counsellor</option>
                        <option value="stop">Stop calling</option>
                        <option value="retry">Retry</option>
                      </select>
                    </TableCell>
                    <TableCell>
                      <Input className="w-28" placeholder="no change" value={tierKey ? draft.tierOnDispositions[tierKey] : ""}
                             onChange={(e) => set("tierOnDispositions", withValue(draft.tierOnDispositions, d, e.target.value))} />
                    </TableCell>
                    <TableCell>
                      <Input className="w-40" placeholder="no change" value={statusKey ? draft.dispositionStatusMap[statusKey] : ""}
                             onChange={(e) => set("dispositionStatusMap", withValue(draft.dispositionStatusMap, d, e.target.value))} />
                    </TableCell>
                    <TableCell className="text-right">
                      {custom && (
                        <Button size="sm" variant="ghost" onClick={() => setDraft((s) => ({
                          ...s,
                          customDispositions: s.customDispositions.filter((x) => x !== d),
                          assignOnDispositions: s.assignOnDispositions.filter((x) => x !== d),
                          stopOnDispositions: s.stopOnDispositions.filter((x) => x !== d),
                          tierOnDispositions: withValue(s.tierOnDispositions, d, ""),
                          dispositionStatusMap: withValue(s.dispositionStatusMap, d, ""),
                        }))}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <div className="flex items-end gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Custom outcome (as the agent returns it)</Label>
              <Input className="w-64" value={newDisposition} onChange={(e) => setNewDisposition(e.target.value)} />
            </div>
            <Button size="sm" variant="outline"
                    disabled={!newDisposition.trim() || dispositions.some((d) => normKey(d) === normKey(newDisposition))}
                    onClick={() => { set("customDispositions", [...draft.customDispositions, newDisposition.trim()]); setNewDisposition(""); }}>
              <Plus className="mr-1 h-4 w-4" /> Add outcome
            </Button>
          </div>
        </TabsContent>

        {/* ---- who gets the lead ---- */}
        <TabsContent value="assignment" className="rounded-md border px-4">
          <Row label="Assignment mode" hint="How a lead the AI qualifies is handed to a counsellor.">
            <select className={selectCls} value={draft.assignmentMode} onChange={(e) => set("assignmentMode", e.target.value)}>
              {Array.from(new Set([...view.assignmentModes, draft.assignmentMode])).map((m) => (
                <option key={m} value={m}>{ASSIGNMENT_LABEL[m] ?? m}</option>
              ))}
            </select>
          </Row>
          <Row label="Hand exhausted leads to a human" hint="When retries run out without an outcome.">
            <Toggle checked={draft.assignExhaustedToHuman} onChange={(v) => set("assignExhaustedToHuman", v)} label="Assign exhausted to human" />
          </Row>
          <Row label="Send qualified leads to the pool" hint="Reassign a qualified lead to the pool instead of keeping its owner.">
            <Toggle checked={draft.reassignQualifiedToPool} onChange={(v) => set("reassignQualifiedToPool", v)} label="Reassign qualified to pool" />
          </Row>
        </TabsContent>

        {/* ---- caps: their own endpoint, saved on their own ---- */}
        <TabsContent value="limits">
          <AiCallLimitsEditor instituteId={instituteId} onSaved={onSaved} />
        </TabsContent>

        <TabsContent value="raw" className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Exactly what is stored, including fields this screen does not show. A field missing here uses its default.
          </p>
          <pre className="max-h-[32rem] overflow-auto rounded-md border bg-muted/40 p-3 text-xs">
            {JSON.stringify(view.data, null, 2)}
          </pre>
        </TabsContent>
      </Tabs>

      {/* Save bar for every tab but Limits, which saves on its own. */}
      <div className="sticky bottom-0 flex flex-wrap items-center gap-3 rounded-md border bg-background p-3 shadow-sm">
        <div className="min-w-0 flex-1 text-sm">
          {changed.length === 0 ? (
            <span className="text-muted-foreground">No unsaved changes. Limits save from their own tab.</span>
          ) : (
            <span><b>{changed.length}</b> unsaved: <span className="text-muted-foreground">{changed.join(", ")}</span></span>
          )}
          {badNumber && <div className="text-xs text-red-600">Fill in every number before saving.</div>}
          {error && <div className="text-xs text-red-600">{error}</div>}
        </div>
        <Button variant="ghost" size="sm" disabled={changed.length === 0 || save.isPending} onClick={() => { setDraft(base); setError(null); }}>
          Discard
        </Button>
        <Button size="sm" disabled={changed.length === 0 || badNumber || save.isPending} onClick={submit}>
          {save.isPending ? "Saving…" : "Save changes"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Only the fields you changed are saved. If the institute saves its own settings page after this, its page
        writes back the copy it loaded — reload before editing if someone there is also making changes.
      </p>
    </div>
  );
}
