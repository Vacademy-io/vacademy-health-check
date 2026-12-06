import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/axios";
import { API_PREFIXES } from "@/lib/constants";

/**
 * Institute agent: staff ask what the platform can do for one institute. The agent reads the source
 * code on main, the capability map generated from it, and that institute's own data (read-only).
 * A question takes from a few seconds to a few minutes, so asking returns a run id and the page polls.
 */
const BASE = `${API_PREFIXES.AI}/institute-agent`;
const KEY = ["super-admin", "institute-agent"] as const;

export type AgentOutcome = "answered" | "setting_change" | "partly_possible" | "gap" | "needs_institute_data";
export type AgentVerdict = "right" | "partly" | "wrong";

export interface GapTicket {
  title?: string;
  client_need?: string;
  closest_existing?: string;
  how_to_build?: string;
  size?: "hours" | "days" | "weeks";
}

export interface AgentResult {
  outcome: AgentOutcome;
  answer: string;
  institute_state?: string;
  where?: string;
  setting?: string;
  staff_note?: string;
  confidence?: "high" | "medium" | "low";
  evidence?: string[];
  gap_ticket?: GapTicket;
}

export interface AgentTraceStep {
  tool: string;
  args: Record<string, string>;
  chars: number;
}

interface RunBase {
  id: string;
  institute_id: string;
  institute_name: string | null;
  question: string;
  route: string | null;
  status: "queued" | "running" | "done" | "error";
  outcome: AgentOutcome | null;
  error: string | null;
  model: string | null;
  cost_usd: number | null;
  seconds: number | null;
  turns: number | null;
  asked_by: string | null;
  asked_by_name: string | null;
  feedback: AgentVerdict | null;
  feedback_note: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface AgentRun extends RunBase {
  result: AgentResult | null;
  trace: AgentTraceStep[] | null;
}

export interface AgentRunRow extends RunBase {
  answer_preview: string;
  gap_title: string | null;
}

export interface AgentRunList {
  runs: AgentRunRow[];
  by_outcome: Record<string, number>;
  by_feedback: Record<string, number>;
}

export interface AgentStatus {
  code_ready: boolean;
  code_fetched_at: number | null;
  map_capabilities: number;
  map_built_from_commit: string | null;
  model: string;
  effort: string;
}

export interface AgentProfile {
  business: string | null;
  commercial: string | null;
  notes: string | null;
  updated_by: string | null;
  updated_at: string | null;
}

const isPending = (s?: string) => s === "queued" || s === "running";

export function useAgentStatus() {
  return useQuery({
    queryKey: [...KEY, "status"],
    queryFn: async () => (await api.get<AgentStatus>(`${BASE}/status`)).data,
    retry: false,
    staleTime: 60_000,
  });
}

export function useAskAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { institute_id: string; question: string; route?: string }) =>
      (await api.post<{ id: string }>(`${BASE}/ask`, body)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: [...KEY, "runs"] }),
  });
}

/** Polls every 3 s while the run is queued or running, then stops. */
export function useAgentRun(runId: string | null) {
  return useQuery({
    queryKey: [...KEY, "run", runId],
    enabled: !!runId,
    queryFn: async () => (await api.get<AgentRun>(`${BASE}/runs/${runId}`)).data,
    refetchInterval: (q) => (isPending(q.state.data?.status) ? 3000 : false),
  });
}

export function useAgentRuns(filters: { instituteId?: string; outcome?: string; feedback?: string }, live: boolean) {
  return useQuery({
    queryKey: [...KEY, "runs", filters],
    queryFn: async () =>
      (
        await api.get<AgentRunList>(`${BASE}/runs`, {
          params: {
            institute_id: filters.instituteId || undefined,
            outcome: filters.outcome || undefined,
            feedback: filters.feedback || undefined,
            limit: 100,
          },
        })
      ).data,
    refetchInterval: live ? 5000 : 60_000,
  });
}

export function useAgentFeedback() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ runId, verdict, note }: { runId: string; verdict: AgentVerdict | null; note?: string }) =>
      (await api.post(`${BASE}/runs/${runId}/feedback`, { verdict, note: note || null })).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useAgentProfile(instituteId: string | null) {
  return useQuery({
    queryKey: [...KEY, "profile", instituteId],
    enabled: !!instituteId,
    queryFn: async () => (await api.get<AgentProfile>(`${BASE}/profile/${instituteId}`)).data,
  });
}

export function useSaveAgentProfile(instituteId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { business: string; commercial: string; notes: string }) =>
      (await api.put<AgentProfile>(`${BASE}/profile/${instituteId}`, body)).data,
    onSuccess: (data) => qc.setQueryData([...KEY, "profile", instituteId], data),
  });
}
