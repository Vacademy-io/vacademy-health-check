import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/axios";
import { API_PREFIXES } from "@/lib/constants";
import { toWire, type Coupon, type CouponInput } from "@/components/coupons/coupons";

export type { Coupon, CouponInput } from "@/components/coupons/coupons";

const QUERY_KEY = ["super-admin", "coupons"] as const;
const BASE = `${API_PREFIXES.ADMIN_CORE}/coupons`;

export function useCoupons() {
  return useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => {
      const { data } = await api.get<Coupon[]>(BASE);
      return data;
    },
  });
}

export function useCreateCoupon() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (coupon: CouponInput) => {
      const { data } = await api.post<Coupon>(BASE, toWire(coupon));
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: QUERY_KEY }),
  });
}

/** Any subset of fields; `{ active: false }` stops a coupon. */
export function useUpdateCoupon() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...patch }: Partial<CouponInput> & { id: string }) => {
      const { data } = await api.put<Coupon>(`${BASE}/${encodeURIComponent(id)}`, toWire(patch));
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: QUERY_KEY }),
  });
}
