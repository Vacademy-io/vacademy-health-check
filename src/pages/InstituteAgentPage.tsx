import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  Search,
  Send,
  ThumbsDown,
  ThumbsUp,
  Wrench,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { ToastStack, useToasts } from "@/components/shared/Toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useInstitutes } from "@/services/institutes-api";
import {
  useAgentFeedback,
  useAgentProfile,
  useAgentRun,
  useAgentRuns,
  useAgentStatus,
  useAskAgent,
  useSaveAgentProfile,
  type AgentOutcome,
  type AgentProfile,
  type AgentRun,
  type AgentRunRow,
  type AgentVerdict,
} from "@/services/institute-agent-api";

const OUTCOMES: Record<AgentOutcome, { label: string; className: string; help: string }> = {
  answered: {
    label: "Answered",
    className: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200",
    help: "It exists and the agent explained how to use it.",
  },
  setting_change: {
    label: "Needs a setting",
    className: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200",
    help: "It exists but something must be switched on first.",
  },
  partly_possible: {
    label: "Partly possible",
    className: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200",
    help: "Part of the need is covered today; the rest is a gap.",
  },
  gap: {
    label: "Gap",
    className: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200",
    help: "The platform cannot do it. Check before telling the client.",
  },
  needs_institute_data: {
    label: "Needs data",
    className: "bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200",
    help: "Depends on records the agent could not reach.",
  },
};

const VERDICTS: Array<{ key: AgentVerdict; label: string }> = [
  { key: "right", label: "Right" },
  { key: "partly", label: "Partly right" },
  { key: "wrong", label: "Wrong" },
];

function OutcomeBadge({ run }: { run: Pick<AgentRun, "status" | "outcome"> }) {
  if (run.status === "queued" || run.status === "running") {
    return (
      <Badge variant="outline" className="gap-1">
        <Loader2 className="h-3 w-3 animate-spin" /> Working
      </Badge>
    );
  }
  if (run.status === "error" || !run.outcome) {
    return <Badge variant="destructive">Failed</Badge>;
  }
  const o = OUTCOMES[run.outcome];
  return (
    <Badge variant="outline" className={cn("border-transparent", o.className)} title={o.help}>
      {o.label}
    </Badge>
  );
}

/** The agent writes plain text with **bold** and line breaks; nothing else is interpreted. */
function AnswerText({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*\n]+\*\*)/g);
  return (
    <div className="whitespace-pre-wrap text-sm leading-6">
      {parts.map((p, i) =>
        p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : <span key={i}>{p}</span>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-md border bg-muted/30 p-3">
      <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</div>
      {children}
    </div>
  );
}

function elapsed(from: string): number {
  return Math.max(0, Math.round((Date.now() - new Date(from).getTime()) / 1000));
}

function InstitutePicker({
  selected,
  onSelect,
}: {
  selected: { id: string; name: string } | null;
  onSelect: (v: { id: string; name: string } | null) => void;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const { data, isFetching } = useInstitutes(0, 8, search);

  if (selected) {
    return (
      <div className="flex items-center gap-2 rounded-md border bg-muted/30 px-3 py-2">
        <Building2 className="h-4 w-4 text-muted-foreground" />
        <span className="font-medium">{selected.name}</span>
        <span className="truncate text-xs text-muted-foreground">{selected.id}</span>
        <Button variant="ghost" size="sm" className="ml-auto h-7 px-2" onClick={() => onSelect(null)}>
          <X className="mr-1 h-3 w-3" /> Change
        </Button>
      </div>
    );
  }
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
      <Input
        className="pl-9"
        placeholder="Search an institute by name"
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
      />
      {open && (
        <div className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-md border bg-popover shadow-md">
          {(data?.content ?? []).map((inst) => (
            <button
              key={inst.id}
              type="button"
              className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-accent"
              onClick={() => {
                onSelect({ id: inst.id, name: inst.name });
                setOpen(false);
              }}
            >
              <span className="font-medium">{inst.name}</span>
              <span className="text-xs text-muted-foreground">
                {[inst.type, inst.lead_tag].filter(Boolean).join(" · ")}
              </span>
            </button>
          ))}
          {!isFetching && (data?.content ?? []).length === 0 && (
            <div className="px-3 py-2 text-sm text-muted-foreground">No institute matches.</div>
          )}
        </div>
      )}
    </div>
  );
}

function TeamNotes({ instituteId }: { instituteId: string }) {
  const { data } = useAgentProfile(instituteId);
  // Remount when the saved notes load or change, so the form starts from them without an effect.
  return <TeamNotesForm key={`${instituteId}:${data?.updated_at ?? "new"}`} instituteId={instituteId} data={data} />;
}

function TeamNotesForm({ instituteId, data }: { instituteId: string; data?: AgentProfile }) {
  const save = useSaveAgentProfile(instituteId);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    business: data?.business ?? "",
    commercial: data?.commercial ?? "",
    notes: data?.notes ?? "",
  });

  const filled = !!(data?.business || data?.commercial || data?.notes);
  return (
    <div className="rounded-md border">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        <span className="font-medium">What our team knows about this institute</span>
        <span className="text-xs text-muted-foreground">
          {filled ? "given to the agent with every question" : "empty — add the kind of business and what was sold"}
        </span>
      </button>
      {open && (
        <div className="space-y-3 border-t p-3">
          <div>
            <Label>Business</Label>
            <Textarea
              className="min-h-[60px]"
              placeholder="e.g. Online dance school. Monthly memberships, live group classes in batches, recordings."
              value={form.business}
              onChange={(e) => setForm({ ...form, business: e.target.value })}
            />
          </div>
          <div>
            <Label>What we sold them</Label>
            <Textarea
              className="min-h-[60px]"
              placeholder="e.g. LMS + live classes, 300 learners, CRM not included."
              value={form.commercial}
              onChange={(e) => setForm({ ...form, commercial: e.target.value })}
            />
          </div>
          <div>
            <Label>Other notes</Label>
            <Textarea
              className="min-h-[60px]"
              placeholder="Their words for things, people to know, open promises."
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>
          <div className="flex items-center gap-3">
            <Button size="sm" disabled={save.isPending} onClick={() => save.mutate(form)}>
              {save.isPending ? "Saving…" : "Save notes"}
            </Button>
            {save.isSuccess && <span className="text-xs text-muted-foreground">Saved.</span>}
            {save.isError && <span className="text-xs text-destructive">Could not save.</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function RunView({ run }: { run: AgentRun }) {
  const feedback = useAgentFeedback();
  const [note, setNote] = useState(run.feedback_note ?? "");
  const [showTrace, setShowTrace] = useState(false);
  const [, tick] = useState(0);
  const pending = run.status === "queued" || run.status === "running";

  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [pending]);

  const res = run.result;
  const gap = res?.gap_ticket;
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <OutcomeBadge run={run} />
          <span className="text-sm font-medium">{run.institute_name}</span>
          {res?.confidence && <span className="text-xs text-muted-foreground">confidence: {res.confidence}</span>}
          <span className="ml-auto text-xs text-muted-foreground">
            {pending
              ? `${elapsed(run.created_at)} s`
              : [run.seconds != null && `${run.seconds} s`, run.cost_usd != null && `$${run.cost_usd.toFixed(4)}`, run.model]
                  .filter(Boolean)
                  .join(" · ")}
          </span>
        </div>
        <CardTitle className="text-base font-medium leading-6">{run.question}</CardTitle>
        {run.route && <div className="text-xs text-muted-foreground">Page: {run.route}</div>}
      </CardHeader>
      <CardContent className="space-y-3">
        {pending && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Reading the code and this institute's data. Usually 15 seconds to 2 minutes; the first question after a
            deploy takes about a minute longer.
          </div>
        )}
        {run.status === "error" && (
          <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 text-destructive" />
            <span>{run.error || "The agent could not finish. Ask again."}</span>
          </div>
        )}
        {res && (
          <>
            <Section title="Answer for the institute">
              <AnswerText text={res.answer} />
            </Section>
            {res.institute_state && (
              <Section title="For this institute right now">
                <AnswerText text={res.institute_state} />
              </Section>
            )}
            {(res.where || res.setting) && (
              <div className="grid gap-3 md:grid-cols-2">
                {res.where && (
                  <Section title="Where">
                    <code className="text-sm">{res.where}</code>
                  </Section>
                )}
                {res.setting && (
                  <Section title="Setting to switch">
                    <AnswerText text={res.setting} />
                  </Section>
                )}
              </div>
            )}
            {gap && (gap.title || gap.client_need) && (
              <div className="rounded-md border border-red-200 bg-red-50/60 p-3 dark:border-red-900 dark:bg-red-950/30">
                <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
                  <Wrench className="h-4 w-4" /> Gap ticket for engineering
                  {gap.size && <Badge variant="outline">size: {gap.size}</Badge>}
                </div>
                <div className="space-y-2 text-sm">
                  {gap.title && <div className="font-medium">{gap.title}</div>}
                  {gap.client_need && (
                    <div>
                      <span className="text-muted-foreground">Client need: </span>
                      {gap.client_need}
                    </div>
                  )}
                  {gap.closest_existing && (
                    <div>
                      <span className="text-muted-foreground">Closest today: </span>
                      {gap.closest_existing}
                    </div>
                  )}
                  {gap.how_to_build && (
                    <div>
                      <span className="text-muted-foreground">How to build: </span>
                      {gap.how_to_build}
                    </div>
                  )}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  An engineer should confirm this is really missing before the client is told.
                </p>
              </div>
            )}
            {res.staff_note && (
              <Section title="Note for our team">
                <AnswerText text={res.staff_note} />
              </Section>
            )}
            <div>
              <button
                type="button"
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => setShowTrace((v) => !v)}
              >
                {showTrace ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                What it looked at ({run.trace?.length ?? 0} lookups, {res.evidence?.length ?? 0} sources)
              </button>
              {showTrace && (
                <div className="mt-2 space-y-2 rounded-md border p-3 text-xs">
                  {(res.evidence ?? []).length > 0 && (
                    <div>
                      <div className="mb-1 font-semibold">Sources</div>
                      <ul className="list-disc space-y-0.5 pl-4">
                        {(res.evidence ?? []).map((e, i) => (
                          <li key={i} className="break-all font-mono">
                            {e}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div>
                    <div className="mb-1 font-semibold">Lookups</div>
                    <ol className="list-decimal space-y-0.5 pl-4">
                      {(run.trace ?? []).map((s, i) => (
                        <li key={i} className="break-all font-mono">
                          <span className="font-semibold">{s.tool}</span> {Object.values(s.args).join(" · ")}
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              <span className="text-sm text-muted-foreground">Was this right?</span>
              {VERDICTS.map((v) => (
                <Button
                  key={v.key}
                  size="sm"
                  variant={run.feedback === v.key ? "default" : "outline"}
                  disabled={feedback.isPending}
                  onClick={() => feedback.mutate({ runId: run.id, verdict: v.key, note })}
                >
                  {v.key === "right" && <ThumbsUp className="mr-1 h-3 w-3" />}
                  {v.key === "wrong" && <ThumbsDown className="mr-1 h-3 w-3" />}
                  {run.feedback === v.key && <Check className="mr-1 h-3 w-3" />}
                  {v.label}
                </Button>
              ))}
              <Input
                className="h-8 min-w-[200px] flex-1"
                placeholder="What was wrong or missing (optional)"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onBlur={() => {
                  if (run.feedback && note !== (run.feedback_note ?? "")) {
                    feedback.mutate({ runId: run.id, verdict: run.feedback, note });
                  }
                }}
              />
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function LogRow({ row, active, onOpen }: { row: AgentRunRow; active: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "grid w-full grid-cols-[110px_1fr_auto] items-start gap-3 border-b px-3 py-2 text-left text-sm hover:bg-accent/50",
        active && "bg-accent/60"
      )}
    >
      <div className="space-y-1">
        <OutcomeBadge run={row} />
        <div className="text-xs text-muted-foreground">{new Date(row.created_at).toLocaleString()}</div>
      </div>
      <div className="min-w-0">
        <div className="truncate font-medium">{row.question}</div>
        <div className="truncate text-xs text-muted-foreground">
          {row.institute_name}
          {row.gap_title ? ` · gap: ${row.gap_title}` : row.answer_preview ? ` · ${row.answer_preview}` : ""}
        </div>
      </div>
      <div className="text-right text-xs text-muted-foreground">
        <div>{row.feedback ? VERDICTS.find((v) => v.key === row.feedback)?.label : "Not reviewed"}</div>
        <div>{row.asked_by_name}</div>
      </div>
    </button>
  );
}

export default function InstituteAgentPage() {
  const [params, setParams] = useSearchParams();
  const { toasts, push, dismiss } = useToasts();
  const status = useAgentStatus();
  const ask = useAskAgent();

  const [institute, setInstitute] = useState<{ id: string; name: string } | null>(() => {
    const id = params.get("institute");
    return id ? { id, name: params.get("name") || id } : null;
  });
  const [question, setQuestion] = useState("");
  const [route, setRoute] = useState("");
  const [runId, setRunId] = useState<string | null>(params.get("run"));
  const [outcome, setOutcome] = useState("");
  const [review, setReview] = useState("");
  const [onlyThis, setOnlyThis] = useState(false);

  const run = useAgentRun(runId);
  const pending = run.data?.status === "queued" || run.data?.status === "running";
  const filters = useMemo(
    () => ({ instituteId: onlyThis ? institute?.id : undefined, outcome, feedback: review }),
    [onlyThis, institute?.id, outcome, review]
  );
  const log = useAgentRuns(filters, pending);

  useEffect(() => {
    const next = new URLSearchParams();
    if (institute) {
      next.set("institute", institute.id);
      next.set("name", institute.name);
    }
    if (runId) next.set("run", runId);
    setParams(next, { replace: true });
  }, [institute, runId, setParams]);

  const submit = () => {
    if (!institute || question.trim().length < 3) return;
    ask.mutate(
      { institute_id: institute.id, question: question.trim(), route: route.trim() || undefined },
      {
        onSuccess: (d) => {
          setRunId(d.id);
          setQuestion("");
        },
        onError: (e) => {
          const s = (e as { response?: { status?: number } })?.response?.status;
          push(
            "error",
            s === 403
              ? "Your account is not on the platform staff list for the AI service."
              : s === 404
                ? "The agent is not deployed yet, or that institute was not found."
                : "Could not start the question. Try again."
          );
        },
      }
    );
  };

  const counts = log.data?.by_outcome ?? {};
  const reviewed = log.data?.by_feedback ?? {};
  const total = Object.values(reviewed).reduce((a, b) => a + b, 0);
  const marked = total - (reviewed.unmarked ?? 0);

  return (
    <div>
      <PageHeader
        title="Institute agent"
        description="Ask what Vacademy can do for an institute. It reads the code on main and that institute's own settings and data, read-only."
        actions={
          status.data ? (
            <span className="text-xs text-muted-foreground">
              {status.data.map_capabilities.toLocaleString()} capabilities mapped · {status.data.model}
            </span>
          ) : status.isError ? (
            <Badge variant="destructive">Agent not reachable</Badge>
          ) : null
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
        <div className="space-y-4">
          <Card>
            <CardContent className="space-y-3 pt-6">
              <InstitutePicker selected={institute} onSelect={setInstitute} />
              {institute && <TeamNotes instituteId={institute.id} />}
              <Textarea
                className="min-h-[96px]"
                placeholder={
                  institute
                    ? "The client's question or need, in their own words. e.g. Students on leave for 3 weeks should stop getting class reminders but keep paying."
                    : "Pick an institute first."
                }
                disabled={!institute}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") submit();
                }}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  className="h-9 max-w-xs"
                  placeholder="Admin page it is about (optional), e.g. /manage-payments"
                  disabled={!institute}
                  value={route}
                  onChange={(e) => setRoute(e.target.value)}
                />
                <Button className="ml-auto" disabled={!institute || question.trim().length < 3 || ask.isPending} onClick={submit}>
                  <Send className="mr-2 h-4 w-4" />
                  {ask.isPending ? "Starting…" : "Ask"}
                </Button>
              </div>
            </CardContent>
          </Card>

          {run.data && <RunView key={run.data.id} run={run.data} />}
          {runId && run.isError && (
            <Card>
              <CardContent className="pt-6 text-sm text-muted-foreground">That question could not be loaded.</CardContent>
            </Card>
          )}
        </div>

        <Card className="self-start">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Question log</CardTitle>
            <div className="text-xs text-muted-foreground">
              {total > 0 ? `${marked} of ${total} answers reviewed` : "Every question is saved here with its outcome."}
              {reviewed.right != null && total > 0 && ` · ${reviewed.right} right`}
              {reviewed.wrong != null && total > 0 && ` · ${reviewed.wrong} wrong`}
            </div>
            <div className="flex flex-wrap gap-1 pt-2">
              <FilterChip active={!outcome} onClick={() => setOutcome("")}>
                All
              </FilterChip>
              {(Object.keys(OUTCOMES) as AgentOutcome[]).map((k) => (
                <FilterChip key={k} active={outcome === k} onClick={() => setOutcome(outcome === k ? "" : k)}>
                  {OUTCOMES[k].label} {counts[k] ? `(${counts[k]})` : ""}
                </FilterChip>
              ))}
              {counts.error ? (
                <FilterChip active={outcome === "error"} onClick={() => setOutcome(outcome === "error" ? "" : "error")}>
                  Failed ({counts.error})
                </FilterChip>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-1">
              <FilterChip active={review === "unmarked"} onClick={() => setReview(review === "unmarked" ? "" : "unmarked")}>
                Not reviewed
              </FilterChip>
              <FilterChip active={review === "wrong"} onClick={() => setReview(review === "wrong" ? "" : "wrong")}>
                Marked wrong
              </FilterChip>
              {institute && (
                <FilterChip active={onlyThis} onClick={() => setOnlyThis((v) => !v)}>
                  Only {institute.name}
                </FilterChip>
              )}
            </div>
          </CardHeader>
          <CardContent className="max-h-[70vh] overflow-auto p-0">
            {(log.data?.runs ?? []).map((row) => (
              <LogRow key={row.id} row={row} active={row.id === runId} onOpen={() => setRunId(row.id)} />
            ))}
            {log.isSuccess && (log.data?.runs ?? []).length === 0 && (
              <div className="p-6 text-center text-sm text-muted-foreground">No questions yet.</div>
            )}
            {log.isError && <div className="p-6 text-center text-sm text-muted-foreground">The log could not be loaded.</div>}
          </CardContent>
        </Card>
      </div>
      <ToastStack toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}

function FilterChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-full border px-2 py-0.5 text-xs",
        active ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"
      )}
    >
      {children}
    </button>
  );
}
