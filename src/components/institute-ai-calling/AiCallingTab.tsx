import { ToastStack, useToasts } from "@/components/shared/Toast";
import { AiCallLimitsEditor } from "@/components/calls/AiCallLimitsEditor";

/** Vacademy-staff controls for an institute's AI calling: daily caps and simultaneous calls. */
export function AiCallingTab({ instituteId }: { instituteId: string }) {
  const { toasts, push, dismiss } = useToasts();
  return (
    <div className="max-w-3xl space-y-4">
      <AiCallLimitsEditor instituteId={instituteId} onSaved={(m) => push("success", m)} />
      <ToastStack toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}
