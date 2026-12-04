import { useState, type ReactNode } from "react";
import { AlertCircle, Loader2, Plus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { Toggle } from "@/components/shared/Toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  appliesLabel,
  couponProblem,
  couponStatus,
  discountLabel,
  istInputToIso,
  isoToIstInput,
  istLabel,
  rupees,
  usesLabel,
  type CouponInput,
  type CouponStatus,
  type DiscountType,
} from "@/components/coupons/coupons";
import { errorText } from "@/components/products/errors";
import { useCoupons, useCreateCoupon, useUpdateCoupon, type Coupon } from "@/services/coupons-api";
import { useProducts, type ProductConfig } from "@/services/products-api";

const ALL_PRODUCTS = "__all__";
const DAY_MS = 24 * 60 * 60 * 1000;

const STATUS_BADGE: Record<CouponStatus, "success" | "secondary" | "outline" | "destructive"> = {
  Active: "success",
  Scheduled: "secondary",
  Expired: "outline",
  Stopped: "destructive",
};

/** The form keeps numbers as typed text so a field can be empty. */
interface CouponForm {
  code: string;
  description: string;
  product: string;
  discount_type: DiscountType;
  discount_value: string;
  applies_plans: boolean;
  applies_pages: boolean;
  applies_setup: boolean;
  plan_keys: string[];
  min_order_inr: string;
  max_redemptions: string;
  once_per_account: boolean;
  starts: string;
  ends: string;
  active: boolean;
}

const optionalNumber = (v: string) => (v.trim() === "" ? null : Number(v));

function newForm(): CouponForm {
  const now = Date.now();
  return {
    code: "",
    description: "",
    product: "evalezy",
    discount_type: "PERCENT",
    discount_value: "",
    applies_plans: true,
    applies_pages: false,
    applies_setup: false,
    plan_keys: [],
    min_order_inr: "",
    max_redemptions: "",
    once_per_account: true,
    starts: isoToIstInput(new Date(now).toISOString()),
    ends: isoToIstInput(new Date(now + 30 * DAY_MS).toISOString()),
    active: true,
  };
}

function formOf(c: Coupon): CouponForm {
  return {
    code: c.code,
    description: c.description ?? "",
    product: c.product_key ?? ALL_PRODUCTS,
    discount_type: c.discount_type,
    discount_value: String(c.discount_value),
    applies_plans: c.applies_plans,
    applies_pages: c.applies_pages,
    applies_setup: c.applies_setup,
    plan_keys: c.plan_keys ?? [],
    min_order_inr: c.min_order_inr == null ? "" : String(c.min_order_inr),
    max_redemptions: c.max_redemptions == null ? "" : String(c.max_redemptions),
    once_per_account: c.once_per_account,
    starts: isoToIstInput(c.starts_at),
    ends: isoToIstInput(c.ends_at),
    active: c.active,
  };
}

function inputOf(f: CouponForm): CouponInput {
  return {
    code: f.code.trim().toUpperCase(),
    description: f.description.trim() || null,
    product_key: f.product === ALL_PRODUCTS ? null : f.product,
    discount_type: f.discount_type,
    discount_value: f.discount_value.trim() === "" ? Number.NaN : Number(f.discount_value),
    applies_plans: f.applies_plans,
    applies_pages: f.applies_pages,
    applies_setup: f.applies_setup,
    plan_keys: f.applies_plans && f.plan_keys.length ? f.plan_keys : null,
    min_order_inr: optionalNumber(f.min_order_inr),
    max_redemptions: optionalNumber(f.max_redemptions),
    once_per_account: f.once_per_account,
    starts_at: istInputToIso(f.starts) ?? "",
    ends_at: istInputToIso(f.ends) ?? "",
    active: f.active,
  };
}

/** Plan keys of the chosen product, or of every product for an all-products coupon. */
function planKeysFor(products: ProductConfig[], product: string): string[] {
  const chosen = product === ALL_PRODUCTS ? products : products.filter((p) => p.product_key === product);
  return [...new Set(chosen.flatMap((p) => (p.plans ?? []).map((plan) => plan.key)).filter(Boolean))];
}

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor?: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function CouponDialog({
  coupon,
  products,
  onClose,
}: {
  /** null = a new coupon. */
  coupon: Coupon | null;
  products: ProductConfig[];
  onClose: () => void;
}) {
  const [form, setForm] = useState<CouponForm>(() => (coupon ? formOf(coupon) : newForm()));
  const [serverError, setServerError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const create = useCreateCoupon();
  const update = useUpdateCoupon();
  const pending = create.isPending || update.isPending;

  const set = <K extends keyof CouponForm>(key: K, value: CouponForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setServerError(null);
  };

  const input = inputOf(form);
  const problem = couponProblem(input);
  const planKeys = planKeysFor(products, form.product);
  // Keys saved on the coupon stay pickable even if the product no longer lists them.
  const shownPlanKeys = [...new Set([...planKeys, ...form.plan_keys])];
  const productKeys = products.map((p) => p.product_key);
  if (form.product !== ALL_PRODUCTS && !productKeys.includes(form.product)) productKeys.push(form.product);

  const submit = () => {
    setTouched(true);
    if (problem) return;
    const done = { onSuccess: onClose, onError: (e: unknown) => setServerError(errorText(e)) };
    if (coupon) update.mutate({ id: coupon.id, ...input }, done);
    else create.mutate(input, done);
  };

  const togglePlan = (key: string, on: boolean) =>
    set("plan_keys", on ? [...form.plan_keys, key] : form.plan_keys.filter((k) => k !== key));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{coupon ? `Edit ${coupon.code}` : "New coupon"}</DialogTitle>
          <DialogDescription>Amounts are in rupees before GST. Times are in IST.</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Code" htmlFor="coupon-code" hint="3 to 40 letters, numbers, - or _. Saved in capitals.">
            <Input
              id="coupon-code"
              className="font-mono uppercase"
              value={form.code}
              onChange={(e) => set("code", e.target.value.toUpperCase())}
            />
          </Field>
          <Field label="Product">
            <Select value={form.product} onValueChange={(v) => set("product", v)}>
              <SelectTrigger aria-label="Product">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_PRODUCTS}>All products</SelectItem>
                {productKeys.map((key) => (
                  <SelectItem key={key} value={key}>
                    {products.find((p) => p.product_key === key)?.display_name ?? key} ({key})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="md:col-span-2">
            <Field label="Description (optional)" htmlFor="coupon-description" hint="Internal note. Customers do not see it.">
              <Textarea
                id="coupon-description"
                rows={2}
                value={form.description}
                onChange={(e) => set("description", e.target.value)}
              />
            </Field>
          </div>
          <Field label="Discount type">
            <Select value={form.discount_type} onValueChange={(v) => set("discount_type", v as DiscountType)}>
              <SelectTrigger aria-label="Discount type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="PERCENT">Percent</SelectItem>
                <SelectItem value="FLAT">Flat amount (₹, before GST)</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label={form.discount_type === "PERCENT" ? "Value (%)" : "Value (₹)"} htmlFor="coupon-value">
            <Input
              id="coupon-value"
              type="number"
              min={0}
              max={form.discount_type === "PERCENT" ? 100 : undefined}
              step="any"
              value={form.discount_value}
              onChange={(e) => set("discount_value", e.target.value)}
            />
          </Field>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Applies to</legend>
          <div className="flex flex-wrap gap-4">
            <Check label="Plans" checked={form.applies_plans} onChange={(v) => set("applies_plans", v)} />
            <Check label="Pay-as-you-go pages" checked={form.applies_pages} onChange={(v) => set("applies_pages", v)} />
            <Check
              label="One-time setup charge"
              checked={form.applies_setup}
              onChange={(v) => set("applies_setup", v)}
            />
          </div>
        </fieldset>

        {form.applies_plans && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Plans</legend>
            {shownPlanKeys.length ? (
              <div className="flex flex-wrap gap-4">
                {shownPlanKeys.map((key) => (
                  <Check
                    key={key}
                    label={key}
                    checked={form.plan_keys.includes(key)}
                    onChange={(on) => togglePlan(key, on)}
                  />
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">This product lists no plans, so it applies to every plan.</p>
            )}
            <p className="text-xs text-muted-foreground">Leave empty for every plan.</p>
          </fieldset>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Minimum order (₹, before GST, optional)" htmlFor="coupon-min">
            <Input
              id="coupon-min"
              type="number"
              min={0}
              value={form.min_order_inr}
              onChange={(e) => set("min_order_inr", e.target.value)}
            />
          </Field>
          <Field label="Total uses cap (optional)" htmlFor="coupon-cap" hint="Empty = no cap.">
            <Input
              id="coupon-cap"
              type="number"
              min={1}
              step={1}
              value={form.max_redemptions}
              onChange={(e) => set("max_redemptions", e.target.value)}
            />
          </Field>
          <div className="md:col-span-2">
            <Check
              label="One use per account"
              checked={form.once_per_account}
              onChange={(v) => set("once_per_account", v)}
            />
          </div>
          <Field label="Starts (IST)" htmlFor="coupon-starts">
            <Input
              id="coupon-starts"
              type="datetime-local"
              value={form.starts}
              onChange={(e) => set("starts", e.target.value)}
            />
          </Field>
          <Field label="Ends (IST)" htmlFor="coupon-ends">
            <Input
              id="coupon-ends"
              type="datetime-local"
              value={form.ends}
              onChange={(e) => set("ends", e.target.value)}
            />
          </Field>
          <div className="flex items-center gap-3 md:col-span-2">
            <Toggle checked={form.active} onChange={(v) => set("active", v)} label="Active" />
            <span className="text-sm">{form.active ? "Active" : "Stopped"}</span>
          </div>
        </div>

        {(touched && problem) || serverError ? (
          <p role="alert" className="flex items-center gap-1 text-sm text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" /> {serverError ?? problem}
          </p>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={pending || (touched && !!problem)}>
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {coupon ? "Save" : "Create coupon"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CouponRow({ coupon, onEdit }: { coupon: Coupon; onEdit: () => void }) {
  const update = useUpdateCoupon();
  const [error, setError] = useState<string | null>(null);
  const status = couponStatus(coupon);

  const setActive = (active: boolean) => {
    setError(null);
    update.mutate({ id: coupon.id, active }, { onError: (e) => setError(errorText(e)) });
  };

  return (
    <TableRow>
      <TableCell>
        <span className="font-mono font-semibold">{coupon.code}</span>
        <p className="text-xs text-muted-foreground">{coupon.product_key ?? "All products"}</p>
        {coupon.description && <p className="max-w-[16rem] text-xs text-muted-foreground">{coupon.description}</p>}
      </TableCell>
      <TableCell>{discountLabel(coupon)}</TableCell>
      <TableCell>{appliesLabel(coupon)}</TableCell>
      <TableCell>{coupon.applies_plans ? (coupon.plan_keys?.length ? coupon.plan_keys.join(", ") : "All") : "—"}</TableCell>
      <TableCell className="whitespace-nowrap text-xs">
        {istLabel(coupon.starts_at)}
        <br />– {istLabel(coupon.ends_at)}
      </TableCell>
      <TableCell>{usesLabel(coupon)}</TableCell>
      <TableCell>{rupees(coupon.discount_given_inr ?? 0)}</TableCell>
      <TableCell>
        <Badge variant={STATUS_BADGE[status]}>{status}</Badge>
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={onEdit}>
            Edit
          </Button>
          <Button variant="outline" size="sm" disabled={update.isPending} onClick={() => setActive(!coupon.active)}>
            {update.isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
            {coupon.active ? "Stop" : "Start again"}
          </Button>
        </div>
        {error && (
          <p role="alert" className="mt-1 max-w-[14rem] text-xs text-destructive">
            {error}
          </p>
        )}
      </TableCell>
    </TableRow>
  );
}

/** Discount codes for plans, pay-as-you-go pages and the setup charge. */
export default function CouponsPage() {
  const coupons = useCoupons();
  const products = useProducts();
  // undefined = closed, null = new coupon.
  const [editing, setEditing] = useState<Coupon | null | undefined>(undefined);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Coupons"
        description="Coupons discount the payment they are entered on (never renewals). A use counts once that payment is paid."
        actions={
          <Button className="gap-2" onClick={() => setEditing(null)}>
            <Plus className="h-4 w-4" /> New coupon
          </Button>
        }
      />

      {coupons.isLoading && <Skeleton className="h-64 w-full" />}
      {coupons.isError && (
        <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
          <AlertCircle className="h-4 w-4" /> {errorText(coupons.error, "The coupons could not be loaded.")}
          <Button variant="outline" size="sm" onClick={() => void coupons.refetch()}>
            Try again
          </Button>
        </p>
      )}
      {coupons.data?.length === 0 && <EmptyState title="No coupons yet" description="Create one with New coupon." />}
      {!!coupons.data?.length && (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Discount</TableHead>
                  <TableHead>Applies to</TableHead>
                  <TableHead>Plans</TableHead>
                  <TableHead>Window (IST)</TableHead>
                  <TableHead>Uses</TableHead>
                  <TableHead>Discount given</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {coupons.data.map((coupon) => (
                  <CouponRow key={coupon.id} coupon={coupon} onEdit={() => setEditing(coupon)} />
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {editing !== undefined && (
        <CouponDialog
          key={editing?.id ?? "new"}
          coupon={editing}
          products={products.data ?? []}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  );
}
