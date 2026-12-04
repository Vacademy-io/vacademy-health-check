import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/axios";
import { API_PREFIXES } from "@/lib/constants";

/**
 * Fields come back camelCase here, unlike the rest of the super-admin surface.
 */
const QUEUE = `${API_PREFIXES.ADMIN_CORE}/ai-queue`;
const OVERVIEW = `${QUEUE}/overview`;

export interface QueueBox {
  slug: string | null;
  maxConcurrent: number | null;
  enabled: boolean | null;
  healthStatus: string | null;
  activeCalls: number | null;
  countsTowardCapacity: boolean | null;
  baseUrl: string | null;
}

export interface QueueCapacity {
  vacademyAiCapacity: number | null;
  vacademyAiInFlight: number | null;
  aavtaarCapacity: number | null;
  aavtaarInFlight: number | null;
  /** When true nothing is throttling — the queue drains as fast as the boxes allow. */
  concurrencyLimitBypassed: boolean | null;
  totalQueued: number | null;
  lanesWithWork: number | null;
  dynamicLaneCapacity: number | null;
  avgCallSeconds: number | null;
  reservedInteractiveSlots: number | null;
  boxes: QueueBox[] | null;
}

/** One institute's share of the queue. */
export interface QueueLane {
  instituteId: string | null;
  instituteName: string | null;
  queued: number | null;
  inFlight: number | null;
  effectiveMaxConcurrent: number | null;
  /** The lane's own override, null when it inherits the dynamic figure. */
  maxConcurrent: number | null;
  etaMinutes: number | null;
  oldestQueuedAt: string | null;
  paused: boolean | null;
}

export interface QueueWaiting {
  id: string;
  instituteName: string | null;
  agentName: string | null;
  phoneNumber: string | null;
  source: string | null;
  status: string | null;
  aheadInLane: number | null;
  etaMinutes: number | null;
  live: boolean | null;
  callStatus: string | null;
}

export interface QueueSnapshot {
  generatedAt: string | null;
  capacity: QueueCapacity | null;
  lanes: QueueLane[] | null;
  waiting: QueueWaiting[] | null;
  waitingTotal: number | null;
  totalsByStatus: Record<string, number> | null;
}

/**
 * A queue is only interesting live, so this polls. `instituteId` narrows the waiting
 * list alone — capacity and lanes stay fleet-wide however it is set.
 */
export function useQueueSnapshot(limit: number, instituteId?: string, refreshMs = 10_000) {
  return useQuery({
    queryKey: ["super-admin", "ai-queue", limit, instituteId ?? ""],
    queryFn: async () => {
      const { data } = await api.get(OVERVIEW, {
        params: instituteId ? { limit, instituteId } : { limit },
      });
      return data as QueueSnapshot;
    },
    refetchInterval: refreshMs,
    refetchOnWindowFocus: true,
  });
}

/** One institute's lane: its simultaneous-call override and what is actually enforced. */
export interface LaneDetail {
  instituteId: string | null;
  instituteName: string | null;
  /** Null = no override; the institute gets the automatic share of the fleet. */
  maxConcurrent: number | null;
  effectiveMaxConcurrent: number | null;
  weight: number | null;
  paused: boolean | null;
  queued: number | null;
  inFlight: number | null;
}

/** An institute's daily AI-call caps and how much of the institute cap the last 24h used. */
export interface CallLimits {
  instituteId: string;
  /** The provider the cap counts dials on. */
  provider: string | null;
  /** As stored; 0 = no override, the server default applies. */
  maxCallsPerDay: number;
  serverDefaultMaxCallsPerDay: number;
  /** The cap actually enforced; 0 = no cap. */
  effectiveMaxCallsPerDay: number;
  maxCallsPerDayPerLead: number;
  /** Dials in the last 24h, failed and unanswered included: the window rolls, it is not a calendar day. */
  placedLast24h: number;
  capReached: boolean;
  /** When capped: when the next dial may go out. */
  nextSlotFreesAt: string | null;
}

export function useLane(instituteId: string | null) {
  return useQuery({
    queryKey: ["super-admin", "ai-queue", "lane", instituteId],
    queryFn: async () => {
      const { data } = await api.get(`${QUEUE}/lanes/${instituteId}`);
      return data as LaneDetail;
    },
    enabled: !!instituteId,
  });
}

/** Null `maxConcurrent` clears the override and returns the institute to the automatic share. */
export function useSetLaneLimit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ instituteId, maxConcurrent }: { instituteId: string; maxConcurrent: number | null }) => {
      const { data } = await api.put(`${QUEUE}/lanes/${instituteId}`, { maxConcurrent });
      return data as LaneDetail;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["super-admin", "ai-queue"] }),
  });
}

export function useCallLimits(instituteId: string | null) {
  return useQuery({
    queryKey: ["super-admin", "ai-queue", "call-limits", instituteId],
    queryFn: async () => {
      const { data } = await api.get(`${QUEUE}/call-limits/${instituteId}`);
      return data as CallLimits;
    },
    enabled: !!instituteId,
    refetchInterval: 60_000,
  });
}

/** Send only the fields to change. `maxCallsPerDay: 0` returns the institute to the server default. */
export function useUpdateCallLimits() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ instituteId, ...body }: {
      instituteId: string; maxCallsPerDay?: number; maxCallsPerDayPerLead?: number;
    }) => {
      const { data } = await api.put(`${QUEUE}/call-limits/${instituteId}`, body);
      return data as CallLimits;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["super-admin", "ai-queue"] }),
  });
}

/** AI_CALLING_SETTING.data as stored; a field missing from `data` takes its default. */
export interface AiCallingSettingsView {
  instituteId: string;
  data: Record<string, unknown>;
  /** Providers this server can place calls with. */
  providers: string[];
  assignmentModes: string[];
  builtInDispositions: string[];
}

export function useAiCallingSettings(instituteId: string | null) {
  return useQuery({
    queryKey: ["super-admin", "ai-queue", "ai-calling-settings", instituteId],
    queryFn: async () => {
      const { data } = await api.get(`${QUEUE}/ai-calling-settings/${instituteId}`);
      return data as AiCallingSettingsView;
    },
    enabled: !!instituteId,
    // A refetch would reset a half-edited form; it reloads after each save instead.
    refetchOnWindowFocus: false,
  });
}

/**
 * Send only the fields that changed. Each replaces that one field on the server; a null
 * removes it so its default applies. Nothing else in the setting is written.
 */
export function useUpdateAiCallingSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ instituteId, changes }: { instituteId: string; changes: Record<string, unknown> }) => {
      const { data } = await api.put(`${QUEUE}/ai-calling-settings/${instituteId}`, { changes });
      return data as AiCallingSettingsView;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["super-admin", "ai-queue"] }),
  });
}
