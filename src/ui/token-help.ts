/**
 * The one set of "how to get your token" instructions shown in Foundry: in the
 * token prompt and from the module settings. Written for players who may never
 * have opened browser tools: one method, one action per step, no jargon.
 * The README carries the same steps plus alternatives for technical users.
 */

/** Chrome extension the in-Foundry steps use. */
export const TOKEN_EXTENSION_URL =
  "https://chromewebstore.google.com/detail/access-token-grabber/dmdogmnoogmaabbeemfjolaohpimiiif";

/** Where players sign in to Demiplane. */
export const DEMIPLANE_APP_URL = "https://app.demiplane.com";

const link = (href: string, text: string): string => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;

/** The step-by-step instructions, as HTML. */
export function buildTokenHelpHtml(): string {
  return `
    <div class="demiplane-token-help">
      <p>Foundry needs a key, called a <strong>token</strong>, to read your character from Demiplane.
        Do this on a computer, in Google Chrome.</p>
      <ol>
        <li>Install ${link(TOKEN_EXTENSION_URL, "Access Token Grabber")}. Click <strong>Add to Chrome</strong>.</li>
        <li>Open ${link(DEMIPLANE_APP_URL, "Demiplane")} and sign in with the account that owns your character.</li>
        <li>Open your character sheet on Demiplane. If it was already open, reload the page.</li>
        <li>Click the puzzle piece at the top right of Chrome, then click <strong>Access Token Grabber</strong>.
          It copies your token for you and says "The most recent token has been copied to your clipboard".</li>
        <li>If it doesn't say that, click the copy button next to the line that starts with "Bearer".</li>
        <li>Come back to Foundry and paste it into the box. Foundry checks it with Demiplane before saving it.</li>
      </ol>
      <p>Your token works like a password. Don't share it with anyone, not even your GM.
        It is saved only in this browser.</p>
      <p>A token lasts about a day. When yours runs out, Foundry asks you for a new one. Repeat these steps.</p>
    </div>`;
}
