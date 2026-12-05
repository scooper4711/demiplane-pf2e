import { MODULE_ID, DEMIPLANE_SHEET_BASE, IMPORT_PLACEHOLDER_NAME } from "../core/index.js";

import { findActorLinkedTo, DEFAULT_WRITE_LEVEL, setWriteLevel } from "../sync/index.js";
import type { ImportCharacterFn } from "../flows/index.js";
import { parseCharacterLinkInput } from "./character-link-input.js";
import { previewCharacter } from "./character-preview.js";
import { ensureWorkingToken } from "./token-dialog.js";
import { warnOnLevelChange } from "./pre-release-warning.js";
import { attachWriteLevelHint, buildWriteLevelField, toWriteLevel } from "./write-level-field.js";

/**
 * The "Import Demiplane Character" sidebar button flow, extracted from the
 * module entrypoint so the branching (invalid input, already linked, missing
 * token, cancelled dialog, import errors) is unit-testable without Foundry.
 */

/**
 * Dialog body for the import prompt. The submitted `characterRef` and
 * `writeLevel` come back parsed.
 */
export function buildImportPromptContent(): string {
  return `<div class="form-group"><label>Demiplane Character UUID or URL</label>
<input type="text" name="characterRef" placeholder="UUID or ${DEMIPLANE_SHEET_BASE}/..." autofocus /></div>
${buildWriteLevelField()}`;
}

/** Whether the current user may import (GMs, including assistants, or actor creators). */
export function canImportCharacters(user: User | null | undefined): boolean {
  return Boolean(user?.isGM || user?.can?.("ACTOR_CREATE"));
}

/**
 * Runs the click flow for the sidebar import button: prompts for a character
 * reference, validates and de-duplicates it, creates the actor, links it, and
 * reports the import outcome. Every branch notifies and returns, so there is
 * no fall-through.
 */
export async function onImportButtonClick(importCharacter: ImportCharacterFn): Promise<void> {
  // DialogV2 wraps `content` in its own <form>, so only the fields are supplied
  // here and the submitted values come back already parsed.
  const result = await foundry.applications.api.DialogV2.input<{ characterRef: string; writeLevel: string }>({
    window: { title: "Import Demiplane Character" },
    content: buildImportPromptContent(),
    ok: { label: "Import" },
    render: (_event, dialog) => attachWriteLevelHint(dialog.element),
  });

  if (!result) return;

  const parsed = parseCharacterLinkInput(result.characterRef);
  if (!parsed.valid) {
    ui.notifications?.error(parsed.error);
    return;
  }
  const characterId = parsed.uuid;

  const alreadyLinked = findActorLinkedTo(characterId);
  if (alreadyLinked) {
    ui.notifications?.error(
      `That Demiplane character is already linked to "${alreadyLinked.name}". ` +
        `Use "Update from Demiplane" on that actor instead of importing again.`
    );
    return;
  }

  const token = await ensureWorkingToken();
  if (!token) return;

  // Read the character before creating anything, so a link this account can't
  // read doesn't leave an empty "Importing..." actor behind.
  const preview = await previewCharacter(characterId, token);
  if (!preview.found) {
    ui.notifications?.error(preview.message);
    return;
  }

  const actor = await Actor.create({ name: IMPORT_PLACEHOLDER_NAME, type: "character" });
  if (!actor) return;

  // The level is stored before the link, so the import already follows it.
  const writeLevel = toWriteLevel(result.writeLevel);
  await setWriteLevel(actor, writeLevel);
  await actor.setFlag(MODULE_ID, "characterId", characterId);
  warnOnLevelChange(DEFAULT_WRITE_LEVEL, writeLevel);
  // The start ("importing, don't modify…") and completion/error toasts are shown
  // by importLinkedCharacter, so every import path reports consistently.
  const summary = await importCharacter(actor, characterId, token);
  // The read passed a moment ago, but can still fail here (an expired token, a
  // dropped connection). The placeholder holds nothing, so don't leave it.
  if (summary.aborted) await actor.delete();
}
