import type { ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

/** An amber note for "not connected yet" and "couldn't load", in the same look as the PM View's. */
export function Notice({ title, detail, action }: { title: string; detail?: string | null; action?: ReactNode }) {
  return (
    <Card className="border-amber-300 dark:border-amber-800">
      <CardContent className="flex gap-3 p-4 text-sm">
        <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{title}</p>
          {detail && <p className="mt-0.5 break-words text-xs text-muted-foreground">{detail}</p>}
        </div>
        {action}
      </CardContent>
    </Card>
  );
}
