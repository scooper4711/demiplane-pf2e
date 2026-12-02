/**
 * Sources the Demiplane client's credential from the `demiplaneToken` setting,
 * the single authoritative copy. Callers reconcile just-in-time before each
 * Demiplane operation so import and push always read the same value.
 *
 * The setting is client-scoped: each player stores their own token in their
 * own browser, because Demiplane only serves a character to the account that
 * owns it.
 */

import { normalizeBearerToken, type DemiplaneClient } from "@scooper4711/demiplane-api";
import { MODULE_ID } from "./types.js";

const TOKEN_KEY = "demiplaneToken";

/** The configured token, cleaned with {@link cleanToken}. */
export function readConfiguredToken(): string {
  return cleanToken((game.settings.get(MODULE_ID, TOKEN_KEY) as string) ?? "");
}

/**
 * A pasted token as the client should send it: `Bearer ` and surrounding
 * space stripped, plus any line breaks or spaces a copy picked up inside it.
 * A token never contains whitespace, and one inside it would make the request
 * fail before it is sent.
 */
export function cleanToken(raw: string): string {
  return normalizeBearerToken(raw).replaceAll(/\s+/g, "");
}

/**
 * Reconciles the client with the current setting and reports whether a token is
 * configured. Always calls `setToken` — an empty value clears the client — so a
 * token added or removed after startup takes effect without a settings-change
 * event on this client.
 */
export function syncClientToken(client: DemiplaneClient): boolean {
  const token = readConfiguredToken();
  client.setToken(token);
  return token.length > 0;
}

/**
 * Removes the token earlier versions stored as a world setting. World Setting
 * documents are sent to every connected client, so leaving it in place would
 * keep exposing that token to all players. When this browser has no token of
 * its own yet, the old value is kept here so the GM's own sync keeps working.
 *
 * Only users allowed to modify world settings (the GM) can delete it; for
 * everyone else this is a no-op.
 *
 * @returns Whether a legacy world token was found and removed.
 */
export async function removeLegacyWorldToken(): Promise<boolean> {
  if (!game.user?.can("SETTINGS_MODIFY")) return false;
  const legacy = game.settings.storage.get("world").getSetting(`${MODULE_ID}.${TOKEN_KEY}`);
  if (!legacy) return false;

  const legacyToken = normalizeBearerToken(parseLegacyValue(legacy.value));
  if (legacyToken && !readConfiguredToken()) {
    await game.settings.set(MODULE_ID, TOKEN_KEY, legacyToken);
  }
  await legacy.delete();
  return true;
}

/** World setting values may arrive JSON-encoded (`"\"abc\""`) or already parsed. */
function parseLegacyValue(value: unknown): string {
  if (typeof value !== "string") return "";
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "string" ? parsed : value;
  } catch {
    return value;
  }
}
