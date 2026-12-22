/**
 * The second sign-in step answers with tokens too, so its answer gets the same allowlist check as
 * the password sign-in: the tokens of an account that may not use the portal are never handed to
 * the browser. (Such tokens would be refused on every later call anyway; this keeps the rule
 * "no non-portal account signs in through this domain" true for both steps.)
 */
export const STEP_VERIFY_PATH = "/auth-service/v1/sign-in-step/verify";

/**
 * True when the answer carries tokens for an account that is not on the list. Reads a clone, so
 * the caller can still pass the original answer on unchanged.
 */
export async function stepAnswerIsForOutsider(
  response: Response,
  usernameOf: (token: string) => unknown,
  isListed: (username: string) => boolean
): Promise<boolean> {
  if (!response.ok) return false;
  let body: Record<string, unknown> | null = null;
  try {
    body = (await response.clone().json()) as Record<string, unknown> | null;
  } catch {
    return false; // no JSON, so no tokens the browser could use
  }
  const token = body && (body.accessToken || body.access_token || body.refreshToken || body.refresh_token);
  if (!token) return false;
  const username = usernameOf(String(token));
  return !username || !isListed(String(username).trim().toLowerCase());
}
