/**
 * Gets a working Demiplane token from the user when an action needs one: the
 * stored token is checked first, and the user is asked for a new one only when
 * there is none, or Demiplane rejected or expired it.
 */

import { normalizeBearerToken } from "@scooper4711/demiplane-api";
import { MODULE_ID, checkToken, readConfiguredToken } from "../core/index.js";
import { escapeHtml } from "./html.js";
import { buildTokenHelpHtml } from "./token-help.js";

/**
 * Returns a token Demiplane accepts, asking the user for one if needed.
 *
 * @returns The working token, or `""` when the user canceled or Demiplane
 *   couldn't be reached (the user has already been told why).
 */
export async function ensureWorkingToken(): Promise<string> {
  const stored = readConfiguredToken();
  const check = await checkToken(stored);
  if (check.status === "ok") return stored;
  if (check.status === "unreachable" || check.status === "error") {
    ui.notifications.error(check.message);
    return "";
  }
  return requestToken(check.message);
}

/**
 * Shows the instructions and a paste box until the user saves a token
 * Demiplane accepts, or cancels. A token is saved only after it passed.
 *
 * @param reason - One sentence saying why the token is needed.
 * @returns The saved token, or `""` when the user canceled.
 */
export async function requestToken(reason: string): Promise<string> {
  let message = reason;
  for (;;) {
    const pasted = await askForToken(message);
    if (pasted === undefined) return "";
    const check = await checkToken(pasted);
    if (check.status === "ok") {
      const token = normalizeBearerToken(pasted);
      await game.settings.set(MODULE_ID, "demiplaneToken", token);
      ui.notifications.info("Your Demiplane token is saved in this browser.");
      return token;
    }
    message = check.message;
  }
}

/** Shows the token instructions on their own, e.g. from the module settings. */
export async function showTokenHelp(): Promise<void> {
  await foundry.applications.api.DialogV2.prompt({
    window: { title: "How to get your Demiplane token" },
    classes: ["demiplane-token-dialog"],
    content: buildTokenHelpHtml(),
    ok: { label: "Close" },
  });
}

/** One round of the prompt. Resolves `undefined` when the user closes it. */
async function askForToken(message: string): Promise<string | undefined> {
  const result = await foundry.applications.api.DialogV2.input<{ token: string }>({
    window: { title: "Connect your Demiplane account" },
    classes: ["demiplane-token-dialog"],
    content: buildTokenPromptContent(message),
    ok: { label: "Check and save", icon: "fa-solid fa-check" },
  });
  return result ? result.token : undefined;
}

/** The prompt body: why it's needed, the steps, and the paste box. */
export function buildTokenPromptContent(message: string): string {
  return `
    <p class="demiplane-token-reason">${escapeHtml(message)}</p>
    ${buildTokenHelpHtml()}
    <div class="form-group">
      <label for="demiplane-token-input">Your Demiplane token</label>
      <input type="password" id="demiplane-token-input" name="token" autocomplete="off" spellcheck="false"
        placeholder="Paste your token here" autofocus />
    </div>`;
}
