import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import axios from "axios";
import api from "@/lib/axios";
import { API_PREFIXES } from "@/lib/constants";

const BASE = API_PREFIXES.WEBINARS;
const KEY = ["webinars"];

/** Times are ISO-8601 instants in UTC; show them in the viewer's own time zone. */
export interface WebinarDto {
  id: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  /** Link admins open to join; null until added. */
  joinUrl: string | null;
  /** Recording (S3 upload or any video link); null until added. */
  recordingUrl: string | null;
  recordingFileId: string | null;
  /** The webinar's live class (session schedule id): admins of PROD institutes join it in one click. */
  liveScheduleId: string | null;
  /** false = hidden from institute admins. */
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

/** On update the API leaves a missing field as it is; an empty string clears description / links. */
export interface UpsertWebinarPayload {
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
  joinUrl: string;
  recordingUrl: string;
  recordingFileId: string | null;
  /** "" clears it. */
  liveScheduleId: string;
  active: boolean;
}

export type WebinarPhase = "live" | "upcoming" | "past";

/** Same rule as the admin dashboard's Webinars panel: LIVE from start until end. */
export function webinarPhase(w: Pick<WebinarDto, "startsAt" | "endsAt">, now = Date.now()): WebinarPhase {
  const start = Date.parse(w.startsAt);
  const end = Date.parse(w.endsAt);
  if (now >= end) return "past";
  if (now >= start) return "live";
  return "upcoming";
}

export function useWebinars() {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => (await api.get<WebinarDto[]>(BASE)).data,
    staleTime: 60 * 1000,
  });
}

export function useCreateWebinar() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpsertWebinarPayload) => (await api.post<WebinarDto>(BASE, payload)).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useUpdateWebinar() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { id: string; payload: Partial<UpsertWebinarPayload> }) =>
      (await api.put<WebinarDto>(`${BASE}/${vars.id}`, vars.payload)).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useDeleteWebinar() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => api.delete(`${BASE}/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export type ScheduleCheck = "empty" | "checking" | "valid" | "invalid" | "unknown";

/**
 * Is this a real live-class SCHEDULE id? The webinar's one-click Join sends it to the join call,
 * which looks it up in session_schedules, so a live-class SESSION id (the one in the public
 * registration link's ?sessionId=) or any typo makes Join fail for every admin. The guest
 * lookup is open (no login) and answers with the parent session id, or an error when no such
 * schedule exists. Plain axios, not `api`: its 511 handler would sign the user out.
 * A network failure or gateway error is "unknown", which must not block saving.
 */
export function useScheduleCheck(scheduleId: string): ScheduleCheck {
  const id = scheduleId.trim();
  const query = useQuery({
    queryKey: ["webinar-schedule-check", id],
    enabled: !!id && !/\s/.test(id),
    retry: false,
    staleTime: 60 * 1000,
    queryFn: async (): Promise<"valid" | "invalid" | "unknown"> => {
      try {
        const { data } = await axios.get<{ sessionId?: string }>(
          "/admin-core-service/live-session/guest/session-id-by-schedule-id",
          { params: { scheduleId: id }, timeout: 10000 },
        );
        return data?.sessionId ? "valid" : "invalid";
      } catch (error) {
        const status = axios.isAxiosError(error) ? error.response?.status : undefined;
        if (status && status >= 400 && ![502, 503, 504].includes(status)) return "invalid";
        return "unknown";
      }
    },
  });
  if (!id) return "empty";
  if (query.isPending) return "checking";
  return query.data ?? "unknown";
}
