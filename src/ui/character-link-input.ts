import { DEMIPLANE_SHEET_BASE } from "../core/index.js";

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** The game system segment of a Demiplane sheet address (`/nexus/<system>/`). */
const NEXUS_PATTERN = /\/nexus\/([^/?#]+)/i;

const PATHFINDER_NEXUS = "pathfinder2e";

const EMPTY_MESSAGE = "Paste the address of your character's page on Demiplane.";

const NOT_A_LINK_MESSAGE =
  "That doesn't look like a link to a Demiplane character. Open your character on Demiplane " +
  `and copy the whole address from the top of the browser. It starts with ${DEMIPLANE_SHEET_BASE}/`;

export type CharacterLinkParseResult = { valid: true; uuid: string } | { valid: false; error: string };

/**
 * Reads a Demiplane character ID from what a user pasted: a bare ID, or the
 * address of the character's page, with or without a trailing slash, query or
 * fragment. Rejects addresses on other sites and characters from other games.
 */
export function parseCharacterLinkInput(input: string): CharacterLinkParseResult {
  const trimmed = input.trim();
  if (!trimmed) return { valid: false, error: EMPTY_MESSAGE };

  const match = UUID_PATTERN.exec(trimmed);
  if (!match) return { valid: false, error: NOT_A_LINK_MESSAGE };
  const uuid = match[0].toLowerCase();
  if (trimmed.length === match[0].length) return { valid: true, uuid };

  if (!isDemiplaneAddress(trimmed)) return { valid: false, error: NOT_A_LINK_MESSAGE };
  const nexus = NEXUS_PATTERN.exec(trimmed)?.[1];
  if (nexus && nexus.toLowerCase() !== PATHFINDER_NEXUS) {
    return {
      valid: false,
      error: `That link is for a character from another game (${nexus}). Only Pathfinder Second Edition characters can be used here.`,
    };
  }
  return { valid: true, uuid };
}

function isDemiplaneAddress(text: string): boolean {
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const host = new URL(withScheme).hostname.toLowerCase();
    return host === "demiplane.com" || host.endsWith(".demiplane.com");
  } catch {
    return false;
  }
}
