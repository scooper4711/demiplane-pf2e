/**
 * Demiplane token helpers: user-facing error text.
 *
 * Raw GraphQL auth failures ("GraphQL errors: could not verify: Jwt expired")
 * mean nothing to a non-technical GM, so they are translated to plain language
 * here, in one place, so every entry point reports the same way. Token
 * normalization (trimming, stripping a pasted `Bearer ` prefix) lives in the
 * demiplane-api client (`normalizeBearerToken` / `setToken`), the single owner
 * of what a clean credential is.
 */

/** Link to the README section explaining how to obtain a token. */
export const TOKEN_HELP_URL = "https://github.com/scooper4711/demiplane-pf2e#getting-the-demiplane-token";

/** Where each user enters their own token, as shown in error messages. */
const TOKEN_SETTING_LOCATION = "Settings > Module Settings > Demiplane PF2e Sync (Your Demiplane Token)";

/** Shown wherever a Demiplane request is attempted without a token in this browser. */
export const NO_TOKEN_MESSAGE = `No Demiplane token configured. Enter your own token in ${TOKEN_SETTING_LOCATION}.`;

/** Hasura/GraphQL phrasings meaning the token expired. */
const TOKEN_EXPIRED_RE = /jwt[^a-z]*expir|expir[^a-z]*jwt|jwt[^a-z]*could not verify|could not verify[^a-z]*jwt/i;

/** Hasura/GraphQL phrasings meaning the token was rejected outright. */
const TOKEN_REJECTED_RE =
  /invalid[^a-z]*jwt|jwt[^a-z]*invalid|unauthorized|forbidden|invalid signature|bad jwt|missing authorization|malformed/i;

/** Whether a failure is the token being expired, rejected, or neither. */
export type TokenFailureKind = "expired" | "rejected" | "other";

/** Classifies a raw API/GraphQL failure by what it says about the token. */
export function classifyTokenFailure(error: unknown): TokenFailureKind {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (TOKEN_EXPIRED_RE.test(message)) return "expired";
  if (TOKEN_REJECTED_RE.test(message)) return "rejected";
  return "other";
}

/**
 * Translates a raw API/GraphQL auth failure into plain language, or null when
 * the error is not token-related (callers then fall back to the raw text).
 */
export function toUserFacingTokenError(error: unknown): string | null {
  const kind = classifyTokenFailure(error);
  if (kind === "expired") {
    return `Your Demiplane token has expired. Paste a new one into ${TOKEN_SETTING_LOCATION}.`;
  }
  if (kind === "rejected") {
    return `Demiplane rejected your token. Check it in ${TOKEN_SETTING_LOCATION}.`;
  }
  return null;
}

/**
 * Always returns displayable text: the plain-language translation for
 * token-related failures, otherwise the raw message untouched.
 */
export function toUserFacingSyncError(error: unknown): string {
  return toUserFacingTokenError(error) ?? (error instanceof Error ? error.message : String(error ?? "Unknown error"));
}
