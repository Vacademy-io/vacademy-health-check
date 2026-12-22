import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  StepError,
  isChannel,
  sendStepCode,
  verifyStepCode,
  type SignInTokens,
  type StepChallenge,
  type StepChannel,
  type StepMethod,
} from "@/lib/sign-in-step";

const CODE_LENGTH = 6;

const SWITCH_LABEL: Record<StepMethod, string> = {
  TOTP: "Use authenticator app",
  EMAIL: "Get a code by email",
  WHATSAPP: "Get a code on WhatsApp",
  RECOVERY: "Use a recovery code",
};

function promptFor(method: StepMethod, challenge: StepChallenge, sent: boolean): string {
  switch (method) {
    case "TOTP":
      return "Enter the 6-digit code from your authenticator app.";
    case "RECOVERY":
      return "Enter one of your recovery codes.";
    case "EMAIL":
      return `${sent ? "We sent a code to" : "Sending a code to"} ${challenge.emailHint ?? "your email"}${sent ? "." : "…"}`;
    default:
      return `${sent ? "We sent a code to" : "Sending a code to"} ${challenge.phoneHint ?? "your phone"} on WhatsApp${sent ? "." : "…"}`;
  }
}

interface SecondStepFormProps {
  challenge: StepChallenge;
  onSignedIn: (tokens: SignInTokens) => Promise<void>;
  /** Back to the password. */
  onBack: () => void;
}

/** The second step of a sign-in: one code, by whichever way the server offers. */
export function SecondStepForm({ challenge, onSignedIn, onBack }: SecondStepFormProps) {
  const first = challenge.methods[0] ?? "EMAIL";
  const [method, setMethod] = useState<StepMethod>(first);
  const [code, setCode] = useState("");
  const [sent, setSent] = useState<Partial<Record<StepChannel, true>>>({});
  const [resendIn, setResendIn] = useState(0);
  const [error, setError] = useState("");
  // This sign-in can't go on (used, timed out, held): only starting again is left.
  const [ended, setEnded] = useState(false);
  // Busy from the start when the first way is a sent code: it is asked for on opening.
  const [busy, setBusy] = useState(() => isChannel(first));
  const submitting = useRef(false);
  const autoSent = useRef(false);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((left) => Math.max(0, left - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  const showFailure = useCallback((failure: unknown) => {
    const step = failure instanceof StepError ? failure : new StepError("Something went wrong. Please try again.");
    setError(step.message);
    if (step.ended) setEnded(true);
    if (step.wait) setResendIn(step.wait);
  }, []);

  const requestCode = useCallback(
    (channel: StepChannel) =>
      sendStepCode(challenge.challenge, channel)
        .then((wait) => {
          setSent((before) => ({ ...before, [channel]: true }));
          setResendIn(wait);
        }, showFailure)
        .finally(() => setBusy(false)),
    [challenge.challenge, showFailure]
  );

  // A code by email or WhatsApp isn't sent with the challenge: ask for it once, straight away.
  useEffect(() => {
    if (autoSent.current || !isChannel(first)) return;
    autoSent.current = true;
    void requestCode(first);
  }, [first, requestCode]);

  function send(channel: StepChannel) {
    setError("");
    setBusy(true);
    void requestCode(channel);
  }

  function switchTo(next: StepMethod) {
    setMethod(next);
    setCode("");
    setError("");
    if (isChannel(next) && !sent[next]) send(next);
  }

  async function verify(value: string) {
    if (submitting.current || ended) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await onSignedIn(await verifyStepCode(challenge.challenge, method, value));
    } catch (failure) {
      setCode("");
      showFailure(failure);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const isRecovery = method === "RECOVERY";
  const ready = isRecovery ? code.trim().length > 0 : code.length === CODE_LENGTH;

  function onCodeChange(raw: string) {
    if (isRecovery) {
      setCode(raw.slice(0, 32));
      return;
    }
    const digits = raw.replace(/\D/g, "").slice(0, CODE_LENGTH);
    setCode(digits);
    if (digits.length === CODE_LENGTH) void verify(digits);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (ready) void verify(code.trim());
  }

  if (ended) {
    return (
      <div className="space-y-4">
        <p role="alert" className="text-sm text-destructive">{error}</p>
        <Button type="button" className="w-full" onClick={onBack}>Sign in again</Button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {promptFor(method, challenge, isChannel(method) && !!sent[method])}
      </p>
      <div className="space-y-2">
        <Label htmlFor="second-step-code">{isRecovery ? "Recovery code" : "Code"}</Label>
        <Input
          key={method}
          id="second-step-code"
          name="second-step-code"
          value={code}
          onChange={(e) => onCodeChange(e.target.value)}
          inputMode={isRecovery ? "text" : "numeric"}
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={isRecovery ? "xxxx-xxxx" : "123456"}
          autoFocus
        />
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full" disabled={busy || !ready}>
        {busy ? "Checking…" : "Continue"}
      </Button>
      <div className="flex flex-col items-start gap-1">
        {isChannel(method) && (
          <Button type="button" variant="link" className="h-auto p-0" disabled={busy || resendIn > 0} onClick={() => send(method)}>
            {resendIn > 0 ? `Send a new code in ${resendIn}s` : sent[method] ? "Send a new code" : "Send the code"}
          </Button>
        )}
        {challenge.methods
          .filter((other) => other !== method)
          .map((other) => (
            <Button key={other} type="button" variant="link" className="h-auto p-0" disabled={busy} onClick={() => switchTo(other)}>
              {SWITCH_LABEL[other]}
            </Button>
          ))}
        <Button type="button" variant="link" className="h-auto p-0 text-muted-foreground" onClick={onBack}>
          Back
        </Button>
      </div>
    </form>
  );
}
