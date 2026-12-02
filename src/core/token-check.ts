/**
 * Checks a Demiplane token against the live API before anything relies on it,
 * and says in plain language what is wrong when it can't be used.
 *
 * The statuses separate "this token is no good" (missing, expired, rejected:
 * ask the user for a new one) from "Demiplane couldn't be asked" (unreachable,
 * error: the token may be fine, so never discard it).
 */

import { DemiplaneApiError, DemiplaneClient } from "@scooper4711/demiplane-api";
import { classifyTokenFailure } from "./token.js";
import { cleanToken } from "./token-source.js";

export type TokenStatus = "ok" | "missing" | "expired" | "rejected" | "unreachable" | "error";

export interface TokenCheck {
  status: TokenStatus;
  /** One plain sentence for the user; empty when the token is fine. */
  message: string;
}

/** HTTP statuses Demiplane answers with when it refuses the credential. */
const REFUSED_STATUSES = new Set([401, 403]);

/** A token is three base64url parts joined by dots. */
const TOKEN_SHAPE_RE = /^[\w-]+\.[\w-]+\.[\w-]+$/;

const MESSAGES: Record<Exclude<TokenStatus, "ok" | "error">, string> = {
  missing: "You haven't added your Demiplane token in this browser yet.",
  expired: "Your Demiplane token has expired. Get a new one with the steps below.",
  rejected: "Demiplane didn't accept that token. Copy it again and paste the whole thing.",
  unreachable: "Couldn't reach Demiplane. Check your internet connection and try again.",
};

/** Shown when Demiplane answered, but with a server error or "too many requests". */
const BUSY_MESSAGE = "Demiplane isn't answering right now. Try again in a few minutes.";

/**
 * Asks Demiplane whether `token` can read characters.
 *
 * @param token - The token as stored or pasted (a leading `Bearer ` is fine).
 * @param client - A client to check with; a fresh one by default, so the
 *   shared client's credential is never changed by a check.
 */
export async function checkToken(token: string, client = new DemiplaneClient()): Promise<TokenCheck> {
  const cleaned = cleanToken(token);
  if (!cleaned) return failure("missing");
  // Checked here, because a token with stray characters makes the request
  // fail before it is sent, which would look like a network problem.
  if (!TOKEN_SHAPE_RE.test(cleaned)) return failure("rejected");
  client.setToken(cleaned);
  try {
    await client.validateToken();
    return { status: "ok", message: "" };
  } catch (error) {
    return describeCheckFailure(error);
  }
}

/** Turns a failed validation into a status and the sentence to show for it. */
export function describeCheckFailure(error: unknown): TokenCheck {
  if (error instanceof DemiplaneApiError) {
    if (REFUSED_STATUSES.has(error.statusCode)) return failure("rejected");
    return { status: "unreachable", message: BUSY_MESSAGE };
  }
  // fetch() rejects with a TypeError when the request never got an answer.
  if (error instanceof TypeError) return failure("unreachable");
  const kind = classifyTokenFailure(error);
  if (kind !== "other") return failure(kind);
  const detail = error instanceof Error ? error.message : String(error);
  return { status: "error", message: `Demiplane reported a problem: ${detail}` };
}

function failure(status: keyof typeof MESSAGES): TokenCheck {
  return { status, message: MESSAGES[status] };
}
