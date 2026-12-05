/**
 * "Connect to Demiplane": lets the owner of a player character that isn't
 * linked yet connect it to their Demiplane character. Built for players, who
 * now hold their own tokens: every step explains itself, and nothing on the
 * actor changes until the token works, the character was read, and the user
 * confirmed what will be replaced.
 */

import { MODULE_ID } from "../core/index.js";
import type { ImportCharacterFn } from "../flows/index.js";
import {
  DEFAULT_WRITE_LEVEL,
  WRITE_LEVEL_FLAG,
  clearAllIssues,
  findActorLinkedTo,
  getLinkedCharacterId,
  setWriteLevel,
  type WriteLevel,
} from "../sync/index.js";
import { parseCharacterLinkInput } from "./character-link-input.js";
import { previewCharacter, type CharacterPreview } from "./character-preview.js";
import { escapeHtml } from "./html.js";
import { ensureWorkingToken } from "./token-dialog.js";
import { warnOnLevelChange } from "./pre-release-warning.js";
import { attachWriteLevelHint, buildWriteLevelField, toWriteLevel } from "./write-level-field.js";

type FoundPreview = Extract<CharacterPreview, { found: true }>;

/** What the link prompt asks for: the character and how much to write back. */
interface LinkRequest {
  characterId: string;
  writeLevel: WriteLevel;
}

/** How many item names the replace warning lists before summarizing the rest. */
const LISTED_ITEMS = 8;

/** Whether `user` may connect `actor`: an unlinked player character they own. */
export function canConnectToDemiplane(actor: Actor, user: User | null | undefined): boolean {
  if (!user || actor.type !== "character") return false;
  if (getLinkedCharacterId(actor)) return false;
  return actor.testUserPermission(user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER);
}

/** Runs the whole connect flow for `actor`. Every step can be canceled. */
export async function connectActorToDemiplane(actor: Actor, importCharacter: ImportCharacterFn): Promise<void> {
  const request = await askForCharacterLink();
  if (!request) return;
  const { characterId } = request;
  if (isLinkedElsewhere(actor, characterId)) return;

  const token = await ensureWorkingToken();
  if (!token) return;

  const preview = await previewCharacter(characterId, token);
  if (!preview.found) {
    ui.notifications.error(preview.message);
    return;
  }
  if (!(await confirmConnect(actor, preview))) return;

  // The dialogs may have stayed open a while: re-check before writing.
  if (!canConnectToDemiplane(actor, game.user) || isLinkedElsewhere(actor, characterId)) return;
  await linkAndImport(actor, request, token, importCharacter);
}

/**
 * Asks for the character's Demiplane address and write level until the
 * address parses, or the user closes the dialog. A retry keeps the level the
 * user already picked.
 *
 * @returns The character ID and write level, or `undefined` when the user canceled.
 */
async function askForCharacterLink(): Promise<LinkRequest | undefined> {
  let problem = "";
  let writeLevel: WriteLevel = DEFAULT_WRITE_LEVEL;
  for (;;) {
    const result = await foundry.applications.api.DialogV2.input<{ characterLink: string; writeLevel: string }>({
      window: { title: "Connect to Demiplane" },
      content: buildLinkPromptContent(problem, writeLevel),
      ok: { label: "Next", icon: "fa-solid fa-arrow-right" },
      render: (_event, dialog) => attachWriteLevelHint(dialog.element),
    });
    if (!result) return undefined;
    writeLevel = toWriteLevel(result.writeLevel);
    const parsed = parseCharacterLinkInput(result.characterLink);
    if (parsed.valid) return { characterId: parsed.uuid, writeLevel };
    problem = parsed.error;
  }
}

/**
 * The link prompt body; `problem` explains why the last paste didn't work, and
 * `writeLevel` is preselected.
 */
export function buildLinkPromptContent(problem: string, writeLevel: WriteLevel = DEFAULT_WRITE_LEVEL): string {
  const problemLine = problem ? `<p class="demiplane-token-reason">${escapeHtml(problem)}</p>` : "";
  return `
    ${problemLine}
    <p>Open your character on Demiplane, copy the address from the top of the browser, and paste it here.</p>
    <div class="form-group">
      <label for="demiplane-character-link">Demiplane character address</label>
      <input type="text" id="demiplane-character-link" name="characterLink" autocomplete="off" spellcheck="false"
        placeholder="https://app.demiplane.com/nexus/pathfinder2e/character-sheet/..." autofocus />
    </div>
    ${buildWriteLevelField(writeLevel)}`;
}

/** Refuses (and says why) when another actor already holds this character. */
function isLinkedElsewhere(actor: Actor, characterId: string): boolean {
  const other = findActorLinkedTo(characterId, actor.id);
  if (!other) return false;
  ui.notifications.error(
    `That Demiplane character is already connected to "${other.name}". Use "Update from Demiplane" on it instead.`
  );
  return true;
}

/**
 * Confirms the connection, naming the Demiplane character. When the actor has
 * items, states plainly that all of them are deleted. Cancel is the default.
 */
async function confirmConnect(actor: Actor, preview: FoundPreview): Promise<boolean> {
  const confirmed = await foundry.applications.api.DialogV2.confirm({
    window: { title: "Connect to Demiplane" },
    content: buildConfirmContent(actor, preview),
    yes: { label: "Connect", icon: "fa-solid fa-link" },
    no: { label: "Cancel", default: true },
  });
  return confirmed === true;
}

export function buildConfirmContent(actor: Actor, preview: FoundPreview): string {
  const target = `<strong>${escapeHtml(preview.name)}</strong> (level ${String(preview.level)})`;
  const names = Array.from(actor.items, (item) => item.name);
  if (names.length === 0) {
    return `<p>Connect <strong>${escapeHtml(actor.name)}</strong> to ${target} on Demiplane?</p>`;
  }
  return `
    <p><strong>Everything on ${escapeHtml(actor.name)} will be deleted</strong> and replaced with ${target}
      from Demiplane. That includes inventory and anything added by hand. This can't be undone.</p>
    <p>${escapeHtml(actor.name)} has ${String(names.length)} ${names.length === 1 ? "item" : "items"}: ${describeItems(names)}</p>`;
}

function describeItems(names: string[]): string {
  const listed = names.slice(0, LISTED_ITEMS).map(escapeHtml).join(", ");
  const rest = names.length - LISTED_ITEMS;
  return rest > 0 ? `${listed}, and ${String(rest)} more.` : `${listed}.`;
}

/**
 * Links the actor at the chosen write level and imports, replacing every item.
 * The level is stored first, so the import already follows it. If the import
 * stopped before changing any item, the link is removed again so the actor is
 * back as it was and the player can simply try again. If it failed partway,
 * the link stays so "Update from Demiplane" can finish the job.
 */
async function linkAndImport(
  actor: Actor,
  request: LinkRequest,
  token: string,
  importCharacter: ImportCharacterFn
): Promise<void> {
  const { characterId, writeLevel } = request;
  const originalIds = Array.from(actor.items, (item) => item.id ?? "");
  await setWriteLevel(actor, writeLevel);
  await actor.setFlag(MODULE_ID, "characterId", characterId);
  warnOnLevelChange(DEFAULT_WRITE_LEVEL, writeLevel);
  try {
    const summary = await importCharacter(actor, characterId, token, { wipe: "all" });
    if (summary.aborted) await unlink(actor);
  } catch (error) {
    const untouched = hasSameItems(actor, originalIds);
    if (untouched) await unlink(actor);
    const reason = error instanceof Error ? error.message : String(error);
    const outcome = untouched ? "Nothing on the character was changed." : "Try Update from Demiplane.";
    ui.notifications.error(`Connecting "${actor.name}" to Demiplane failed. ${outcome} (${reason})`);
  }
}

/**
 * Whether the actor holds exactly the items it had before the import: none
 * deleted and none added. Checking only for deletions would call an empty
 * actor untouched even after the import filled it.
 */
export function hasSameItems(actor: Actor, originalIds: string[]): boolean {
  const currentIds = Array.from(actor.items, (item) => item.id ?? "");
  return currentIds.length === originalIds.length && originalIds.every((id) => currentIds.includes(id));
}

/** Takes the actor back to unlinked, without the failed attempt's level or issues. */
async function unlink(actor: Actor): Promise<void> {
  await actor.unsetFlag(MODULE_ID, "characterId");
  await actor.unsetFlag(MODULE_ID, WRITE_LEVEL_FLAG);
  clearAllIssues(actor);
}
