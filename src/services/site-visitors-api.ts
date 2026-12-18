// Website visitors: what the vacademy.io homepage reported, read from the portal's own store
// (/site-api/v1, server/site-visitors.ts). Separate from the platform backend, like the PM store.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/axios";
import type { SiteSummary, VisitorDetail, VisitorList } from "@/lib/site-visitors";

const KEY = ["super-admin", "site-visitors"] as const;
/** Everything this page has fetched; invalidate it to refresh the whole page. */
export const SITE_QUERY_KEY = KEY;
export const SITE_API = "/site-api/v1";
/** Rows per page in the Visitors table. */
export const VISITORS_PAGE_SIZE = 50;

/** The server's own words for a failure ("Sign in to the portal…"), else the network error. */
export function siteApiError(e: unknown): string {
  const data = (e as { response?: { data?: { message?: string } } })?.response?.data;
  return data?.message ?? (e as Error)?.message ?? String(e);
}

/** Counts for the last `days` days. Days on the chart are the viewer's own calendar days. */
export function useSiteSummary(days: number) {
  return useQuery({
    queryKey: [...KEY, "summary", days],
    queryFn: async () => (await api.get<SiteSummary>(`${SITE_API}/summary`, { params: { days, tz: -new Date().getTimezoneOffset() } })).data,
    staleTime: 60_000,
    retry: false,
  });
}

export interface VisitorFilters {
  days: number;
  /** A segment, "none" (did not pick), "other", or "" for everyone. */
  top: string;
  leadOnly: boolean;
  search: string;
  page: number;
  size: number;
}

export function useSiteVisitors(f: VisitorFilters) {
  return useQuery({
    queryKey: [...KEY, "visitors", f.days, f.top, f.leadOnly, f.search, f.page, f.size],
    queryFn: async () =>
      (
        await api.get<VisitorList>(`${SITE_API}/visitors`, {
          params: { days: f.days, top: f.top || undefined, lead: f.leadOnly ? 1 : undefined, q: f.search || undefined, page: f.page, size: f.size },
        })
      ).data,
    staleTime: 60_000,
    retry: false,
    placeholderData: keepPreviousData,
  });
}

export function useSiteVisitor(id: string | null) {
  return useQuery({
    queryKey: [...KEY, "visitor", id],
    queryFn: async () => (await api.get<{ visitor: VisitorDetail }>(`${SITE_API}/visitors/${encodeURIComponent(id!)}`)).data.visitor,
    enabled: !!id,
    retry: false,
  });
}

/** Removes one entry (a test visit, for example). The counts refresh afterwards. */
export function useDeleteSiteVisitor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await api.delete<{ deleted: boolean }>(`${SITE_API}/visitors/${encodeURIComponent(id)}`)).data,
    onSuccess: () => {
      // Refresh the counts and the list. The entry itself is not asked for again: it would only answer "no such visitor".
      void qc.invalidateQueries({ queryKey: [...KEY, "summary"] });
      void qc.invalidateQueries({ queryKey: [...KEY, "visitors"] });
    },
  });
}
