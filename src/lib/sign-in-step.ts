/**
 * The second step of a sign-in. After the right password, auth-service may answer with a
 * challenge instead of tokens: a code by email or WhatsApp, from an authenticator app, or a
 * recovery code finishes the sign-in.
 *
 * No React and no "@/" imports here, so `npm test` can load it.
 */

const STEP_BASE = "/auth-service/v1/sign-in-step";

/** Tells auth-service this sign-in screen can show the second step. Without it, it refuses. */
export const SIGN_IN_STEP_HEADERS: Record<string, string> = { "X-Client-Sign-In-Step": "1" };

export const STEP_METHODS = ["TOTP", "EMAIL", "WHATSAPP", "RECOVERY"] as const;
export type StepMethod = (typeof STEP_METHODS)[number];
export type StepChannel = "EMAIL" | "WHATSAPP";

export interface StepChallenge {
  challenge: string;
  methods: StepMethod[];
  emailHint: string | null;
  phoneHint: string | null;
}

export interface SignInTokens {
  accessToken: string;
  refreshToken: string;
}

export type SignInAnswer = { tokens: SignInTokens } | { challenge: StepChallenge };

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object";
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

export const isChannel = (method: StepMethod): method is StepChannel => method === "EMAIL" || method === "WHATSAPP";

/** What a sign-in answered: tokens, or a request for the second step. Null when it is neither. */
export function readSignInAnswer(body: unknown): SignInAnswer | null {
  if (!isRecord(body)) return null;
  if (body.second_step_required === true) {
    const challenge = text(body.challenge);
    if (!challenge) return null;
    const listed = Array.isArray(body.methods) ? body.methods : [];
    const methods = listed.filter((m): m is StepMethod => (STEP_METHODS as readonly unknown[]).includes(m));
    return {
      challenge: {
        challenge,
        methods: methods.length ? methods : ["EMAIL"],
        emailHint: text(body.email_hint),
        phoneHint: text(body.phone_hint),
      },
    };
  }
  const accessToken = text(body.accessToken) ?? text(body.access_token);
  const refreshToken = text(body.refreshToken) ?? text(body.refresh_token);
  return accessToken && refreshToken ? { tokens: { accessToken, refreshToken } } : null;
}

/**
 * A refusal from the second step. `ended` means this sign-in cannot go on: the person has to
 * enter the password again.
 */
export class StepError extends Error {
  readonly ended: boolean;
  /** Seconds to wait before asking for another code, when the server said so. */
  readonly wait: number | null;

  constructor(message: string, ended = false, wait: number | null = null) {
    super(message);
    this.name = "StepError";
    this.ended = ended;
    this.wait = wait;
  }
}

/** Seconds between two codes when the server does not say. */
export const RESEND_WAIT_SECONDS = 30;

/** Turns a refusal ({code, message} with a status) into what the screen shows. */
export function stepErrorOf(status: number, body: unknown, retryAfter: string | null = null): StepError {
  const code = isRecord(body) ? body.code : null;
  const seconds = Number(retryAfter);
  const wait = retryAfter && Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null;
  switch (code) {
    case "SIGN_IN_STEP_WRONG_CODE":
      return new StepError("That code didn't work. Please try again.");
    case "SIGN_IN_STEP_INVALID_CHALLENGE":
      return new StepError("This sign-in has ended. Please sign in again.", true);
    case "SIGN_IN_STEP_TOO_MANY_SENDS":
      return new StepError("Please wait a little before asking for another code.", false, wait ?? RESEND_WAIT_SECONDS);
    case "SIGN_IN_STEP_HELD":
      return new StepError("Too many wrong codes. Please wait a few minutes, then sign in again.", true);
    case "SIGN_IN_STEP_METHOD_UNAVAILABLE":
      return new StepError("Ask for a code first, or choose another way.");
    default:
      if (status === 429) return new StepError("Too many tries. Please wait a few minutes, then sign in again.", true);
      // The portal's own proxy answers {message, reason} when the account may not be here.
      if (status === 403 && isRecord(body) && text(body.reason)) {
        return new StepError(text(body.message) ?? "Access denied.", true);
      }
      return new StepError("Something went wrong. Please try again.");
  }
}

async function post(path: string, body: unknown): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${STEP_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...SIGN_IN_STEP_HEADERS },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new StepError("No connection. Check your internet and try again.");
  }
  let answer: unknown = null;
  try {
    answer = await res.json();
  } catch {
    /* no JSON body */
  }
  if (!res.ok) throw stepErrorOf(res.status, answer, res.headers.get("Retry-After"));
  return answer;
}

/** Sends (or sends again) a code. Answers the seconds before another one may be asked for. */
export async function sendStepCode(challenge: string, channel: StepChannel): Promise<number> {
  const answer = await post("/send", { challenge, channel });
  const seconds = isRecord(answer) ? Number(answer.resend_after) : NaN;
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : RESEND_WAIT_SECONDS;
}

/** Finishes the sign-in. This portal never asks the server to remember the device. */
export async function verifyStepCode(challenge: string, method: StepMethod, code: string): Promise<SignInTokens> {
  const answer = await post("/verify", { challenge, method, code, remember_device: false });
  if (isRecord(answer) && answer.session_limit_exceeded === true) {
    throw new StepError("You are signed in on too many devices. Sign out on one of them, then sign in again.", true);
  }
  const parsed = readSignInAnswer(answer);
  if (!parsed || !("tokens" in parsed)) throw new StepError("Something went wrong. Please try again.");
  return parsed.tokens;
}
