/**
 * Reads a Demiplane character's name and level before anything is created or
 * replaced, so the user can confirm they picked the right one, and so a link
 * their account can't read fails before the actor is touched.
 */

import { DemiplaneClient } from "@scooper4711/demiplane-api";
import { NOT_PATHFINDER_MESSAGE, isPathfinderCharacter, toUserFacingSyncError } from "../core/index.js";

export type CharacterPreview = { found: true; name: string; level: number } | { found: false; message: string };

/** Shown when the token works but Demiplane returns no such character for it. */
export const NOT_YOUR_CHARACTER_MESSAGE =
  "Demiplane didn't find this character for your account. Check the link. " +
  "If the character belongs to someone else, that player has to connect it with their own token.";

/**
 * @param characterId - The Demiplane character UUID.
 * @param token - A token that already passed {@link ensureWorkingToken}.
 * @param client - A client to read with; a fresh one by default, so the shared
 *   client's credential is never changed by a preview.
 */
export async function previewCharacter(
  characterId: string,
  token: string,
  client = new DemiplaneClient()
): Promise<CharacterPreview> {
  client.setToken(token);
  try {
    const character = await client.fetchCharacterData(characterId);
    if (!isPathfinderCharacter(character.engineCacheIdsBySource)) {
      return { found: false, message: NOT_PATHFINDER_MESSAGE };
    }
    return { found: true, name: character.name ?? "Unnamed character", level: character.level ?? 1 };
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    if (raw.startsWith("Character not found")) return { found: false, message: NOT_YOUR_CHARACTER_MESSAGE };
    return { found: false, message: toUserFacingSyncError(error) };
  }
}
