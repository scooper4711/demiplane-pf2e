import { getWriteLevel, isSyncActive, levelWrites, setWriteLevel, type WriteLevel } from "../sync/index.js";
import { warnOnLevelChange } from "./pre-release-warning.js";
import { attachWriteLevelHint, showWriteLevel } from "./write-level-field.js";

/**
 * The write-level dropdown in a character's Demiplane window: saving each
 * pick, and keeping the window's Push button in step with the saved level.
 */

/**
 * Saves a new write level as soon as it is picked. Saves run one after another,
 * so quick changes can't race, and nothing else follows a level until its save
 * has landed: on failure the dropdown goes back to the saved level and the user
 * is told; on success the Push button follows it (DialogV2 buttons are static
 * after render) and the pre-release warning is shown if writing just started.
 */
export function attachWriteLevelSelect(actor: Actor, dialog: foundry.applications.api.DialogV2): void {
  let saved = getWriteLevel(actor);
  let queue = Promise.resolve();
  attachWriteLevelHint(dialog.element, (level) => {
    queue = queue.then(async () => {
      if (await saveWriteLevel(actor, dialog, { from: saved, to: level })) saved = level;
    });
  });
}

/** Saves one level change and brings the window in line with the outcome. */
async function saveWriteLevel(
  actor: Actor,
  dialog: foundry.applications.api.DialogV2,
  change: { from: WriteLevel; to: WriteLevel }
): Promise<boolean> {
  try {
    await setWriteLevel(actor, change.to);
  } catch (error) {
    showWriteLevel(dialog.element, change.from);
    const reason = error instanceof Error ? error.message : String(error);
    ui.notifications.error(`The write level for "${actor.name}" couldn't be saved. (${reason})`);
    return false;
  }
  // An earlier failed save may have put the dropdown back; end on what saved.
  showWriteLevel(dialog.element, change.to);
  updatePushButton(actor, dialog, change.to);
  warnOnLevelChange(change.from, change.to);
  return true;
}

function updatePushButton(actor: Actor, dialog: foundry.applications.api.DialogV2, level: WriteLevel): void {
  const push = dialog.element.querySelector<HTMLButtonElement>('button[data-action="push"]');
  if (!push) return;
  const state = pushButtonState(levelWrites(level), isSyncActive(actor));
  push.disabled = state.disabled;
  push.dataset.tooltip = state.tooltip;
}

/** Whether Push is available and, when it isn't, why. */
export function pushButtonState(writingOn: boolean, syncing: boolean): { disabled: boolean; tooltip: string } {
  if (!writingOn) {
    return { disabled: true, tooltip: "Choose a “Write to Demiplane” level above Read-only to push to Demiplane." };
  }
  if (syncing) return { disabled: true, tooltip: "An import or push is already in progress for this character." };
  return { disabled: false, tooltip: "" };
}
