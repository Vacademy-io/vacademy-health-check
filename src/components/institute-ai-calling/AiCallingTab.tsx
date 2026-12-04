import { ToastStack, useToasts } from "@/components/shared/Toast";
import { AiCallingSettingsEditor } from "./AiCallingSettingsEditor";

/** Vacademy-staff view of an institute's whole AI calling setup: settings, agents, outcomes and limits. */
export function AiCallingTab({ instituteId }: { instituteId: string }) {
  const { toasts, push, dismiss } = useToasts();
  return (
    <div className="max-w-5xl">
      <AiCallingSettingsEditor instituteId={instituteId} onSaved={(m) => push("success", m)} />
      <ToastStack toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}
