/**
 * "Disconnect from Demiplane": the actor keeps everything it has, but stops
 * syncing. Every flag that ties it to a Demiplane character is removed, so it
 * is an ordinary actor again, and "Connect to Demiplane" treats it like any
 * other unlinked one (warning that its items will be replaced).
 */

import { MODULE_ID } from "../core/index.js";
import { getLinkedCharacterId } from "../sync/index.js";
import type { SyncFlowDeps } from "./sync-flows.js";

/** Disconnects a linked actor from Demiplane, keeping its items. */
export type DisconnectCharacterFn = (actor: Actor) => Promise<void>;

/**
 * The actor flags that belong to its Demiplane link: the link itself, its
 * write level, the sync baseline, the sync marks, the issue lists and the player's choice picks
 * for that character. Item flags stay: they describe where an item came from.
 */
const LINK_FLAGS = [
  "characterId",
  "writeLevel",
  "lastUpdated",
  "engineSig",
  "lastImportTimestamp",
  "lastExportTimestamp",
  "syncActiveTokens",
  "importIssues",
  "exportIssues",
  "unmappedSlugs",
  "unresolvedChoices",
  "choiceOverrides",
  "issuesAcknowledged",
  "conflictNotified",
] as const;

export async function disconnectLinkedCharacter(
  actor: Actor,
  deps: Pick<SyncFlowDeps, "exportManager">
): Promise<void> {
  const characterId = getLinkedCharacterId(actor);
  if (!characterId) return;
  // Queued edits first, so a debounce firing mid-way can't push them.
  deps.exportManager.discardPending(characterId);
  // One at a time, the link last, so the actor never looks unlinked while
  // still holding its sync marks.
  const present = LINK_FLAGS.filter((key) => key !== "characterId" && actor.getFlag(MODULE_ID, key) !== undefined);
  for (const key of present) {
    await actor.unsetFlag(MODULE_ID, key);
  }
  await actor.unsetFlag(MODULE_ID, "characterId");
}
