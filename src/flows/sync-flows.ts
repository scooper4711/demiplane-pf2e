import { MODULE_ID, debugLog, characterSystem } from "../core/index.js";
import type { ImportSummary } from "../core/index.js";

import { deleteAllItems, deleteImportedItems } from "../import/index.js";
import type { ExportManager, ExportResult } from "../export/index.js";
import { queueAllItemChanges, queueAllDetailChanges, queueCombatResourceChanges } from "../export/index.js";

import { beginSyncPause, endSyncPause, clearSyncPause, isSyncActive } from "../sync/index.js";
import {
  resetImportIssues,
  addImportIssues,
  setUnmappedSlugs,
  setUnresolvedChoices,
  addExportIssue,
  hasNotifiedConflict,
  markConflictNotified,
  clearConflictNotified,
} from "../sync/index.js";
import { isWritingEnabled, canWriteSessionState } from "../sync/index.js";

// Re-exported so wiring and tests share one definition.
export type { ExportResult };

/**
 * How long to keep the sync guard active AFTER an import's writes finish.
 *
 * Import creates/deletes items via createEmbeddedDocuments/deleteEmbeddedDocuments,
 * but Foundry fires the resulting item hooks — and PF2e re-prepares derived data
 * (which can itself delete/recreate embedded items) — on later ticks, after the
 * import promise has already resolved. If the guard released the instant the
 * import returned, one of those late `deleteItem` hooks would be seen as a user
 * edit, queue an item delete, and the debounced push would DELETE the item on
 * Demiplane. Holding the guard past the export debounce window closes that hole.
 *
 * Must be greater than the export debounce (2s) so any push a late hook schedules
 * is still suppressed when it tries to flush.
 */
const SYNC_RELEASE_GRACE_MS = 5000;

/**
 * The import side of the sync flows. Structural so tests can substitute a
 * fake; the real `ImportOrchestrator` satisfies it.
 */
export interface ImportOrchestratorLike {
  importCharacter(
    actor: Actor,
    characterId: string,
    options: { token: string; beforeWrite?: () => Promise<void> }
  ): Promise<ImportSummary>;
}

/**
 * What to clear before an import writes: `"imported"` removes only items an
 * earlier import created (an update), `"all"` removes every item (connecting
 * an existing PC, after the player confirmed it).
 */
export type WipeMode = "imported" | "all";

/** Options for {@link importLinkedCharacter}. */
export interface ImportFlowOptions {
  wipe?: WipeMode;
}

/** Collaborators the flows need. Built once in `module.ts` from the real singletons. */
export interface SyncFlowDeps {
  exportManager: ExportManager;
  importOrchestrator: ImportOrchestratorLike;
}

/** Import a linked character, with `wipe` for full re-imports. */
export type ImportCharacterFn = (
  actor: Actor,
  characterId: string,
  token: string,
  options?: ImportFlowOptions
) => Promise<ImportSummary>;

/** Push local changes for a linked actor to Demiplane. */
export type ExportCharacterFn = (actor: Actor) => Promise<ExportResult>;

export async function importLinkedCharacter(
  actor: Actor,
  characterId: string,
  token: string,
  deps: SyncFlowDeps,
  options: ImportFlowOptions = {}
): Promise<ImportSummary> {
  // Every import path funnels through here, so the start/completion toasts live
  // here too — one place, shown consistently for a sidebar import, a manual
  // "Update from Demiplane", or a conflict-triggered re-import alike (the last
  // used to be silent).
  notifyImportStarting(actor);
  deps.exportManager.suspend(characterId);
  // Mark the character as syncing so every connected client (including this one)
  // pauses its pushes while the import rewrites the actor. This prevents the
  // import's own actor updates from echoing back to Demiplane via other clients.
  // beginSyncPause sits inside the try so a throw can't strand the suspension
  // (a stuck suspend silently drops every later queued change), and its token
  // is threaded through so overlapping syncs clear exactly their own mark.
  let syncToken: string | undefined;
  try {
    syncToken = await beginSyncPause(actor);
    // The wipe runs as the orchestrator's beforeWrite step: only after the
    // token was accepted and the character was read, so a failed read can never
    // delete anything. It still runs inside the pause, because the delete hook
    // would otherwise read these removals as user edits and push them, deleting
    // the real items on Demiplane.
    const { wipe } = options;
    const summary = await deps.importOrchestrator.importCharacter(actor, characterId, {
      token,
      ...(wipe ? { beforeWrite: () => wipeActor(actor, wipe) } : {}),
    });
    await recordImportOutcome(actor, summary);
    return summary;
  } finally {
    // Release the guard AFTER a grace window, not immediately: the import's own
    // item hooks and PF2e's post-import re-preparation fire on later ticks, and
    // releasing now would let one of those late `deleteItem` events push a
    // deletion to Demiplane. Scheduled (not awaited) so the import still returns
    // promptly; the suspend ref-count and the sync token stay held meanwhile.
    scheduleSyncRelease(actor, characterId, syncToken, deps.exportManager);
  }
}

/**
 * Clears the actor before the import writes. Replacing a whole PC must not
 * continue after a failed delete (the import would merge on top of the old
 * character), so `"all"` lets the failure stop the import. An update keeps
 * going: duplicates are recoverable, and the read already succeeded.
 */
async function wipeActor(actor: Actor, mode: WipeMode): Promise<void> {
  if (mode === "all") {
    const deleted = await deleteAllItems(actor);
    debugLog(`[connect] Deleted all ${deleted} items before import`);
    return;
  }
  try {
    const deleted = await deleteImportedItems(actor);
    if (deleted > 0) debugLog(`[update] Deleted ${deleted} previously imported items`);
  } catch (error) {
    debugLog(`[update] failed to delete imported items before import: ${String(error)}`);
  }
}

/**
 * Stores what the import found and tells the user. An aborted import changed
 * nothing, so the previous unmapped items and choices stay as they were.
 */
async function recordImportOutcome(actor: Actor, summary: ImportSummary): Promise<void> {
  if (summary.aborted) {
    await addImportIssues(actor, summary.errors);
    notifyImportAborted(actor, summary);
    return;
  }
  resetImportIssues(actor);
  setUnmappedSlugs(actor, summary.unmapped);
  setUnresolvedChoices(actor, summary.unresolvedChoices);
  await addImportIssues(actor, summary.errors);
  notifyImportComplete(actor, summary);
}

/** Toast for an import that stopped before touching the actor. */
function notifyImportAborted(actor: Actor, summary: ImportSummary): void {
  ui.notifications.error(
    `Could not import "${actor.name}" from Demiplane. Nothing on the character was changed. ${summary.errors.join("; ")}`
  );
}

/**
 * Toast shown as an import begins, warning the user not to touch the actor while
 * it runs. The import rewrites items and actor data, and local edits made during
 * that window race the import's writes (and can be pushed back to Demiplane), so
 * the guidance to wait is the point of this notification.
 */
function notifyImportStarting(actor: Actor): void {
  ui.notifications.info(
    `Importing "${actor.name}" from Demiplane — please don't modify this character until the import completes.`
  );
}

/**
 * Toast shown once an import finishes: a clear "completed" message with the item
 * count, or an error summary when the import reported problems. Paired with
 * {@link notifyImportStarting} so every import bookends with a start and an end.
 */
function notifyImportComplete(actor: Actor, summary: ImportSummary): void {
  const unmatched = describeUnmatched(summary.unmapped.length);
  if (summary.errors.length > 0) {
    ui.notifications.error(`Import of "${actor.name}" completed with errors: ${summary.errors.join("; ")}${unmatched}`);
    return;
  }
  ui.notifications.info(`Import of "${actor.name}" complete — ${String(summary.itemsImported)} items.${unmatched}`);
}

/**
 * Says what to do about items that had no Foundry match. Only a GM can map
 * them, so a player is told to ask, and both are told to update afterwards:
 * a mapping takes effect on the next import.
 */
export function describeUnmatched(count: number): string {
  if (count === 0) return "";
  const items = count === 1 ? "1 item from Demiplane has" : `${String(count)} items from Demiplane have`;
  if (game.user?.isGM) {
    return ` ${items} no Foundry match yet. Map them in the Demiplane Mapping screen, then update again.`;
  }
  return (
    ` ${items} no Foundry match yet. Ask your GM to map them, then update again.` +
    " The Demiplane button on the character sheet lists them."
  );
}

/**
 * Releases the import sync guard (`endSyncPause` + `exportManager.resume`) after
 * {@link SYNC_RELEASE_GRACE_MS}, so item hooks the import triggers on later ticks
 * remain suppressed and cannot push item deletions back to Demiplane.
 */
function scheduleSyncRelease(
  actor: Actor,
  characterId: string,
  syncToken: string | undefined,
  exportManager: ExportManager
): void {
  setTimeout(() => {
    void endSyncPause(actor, syncToken);
    exportManager.resume(characterId);
  }, SYNC_RELEASE_GRACE_MS);
}

export async function exportLinkedCharacter(actor: Actor, deps: SyncFlowDeps): Promise<ExportResult> {
  // The write level is the master write switch. At "read-only" the push would be a
  // no-op, so tell the user plainly rather than doing the work and reporting a
  // misleading "pushed" success.
  if (!isWritingEnabled(actor)) {
    ui.notifications.warn(
      `Writing to Demiplane is off, so nothing was pushed for "${actor.name}". Choose a write level in its Demiplane window to sync to Demiplane.`
    );
    return { success: false, error: "Writing to Demiplane is off" };
  }

  const result = await pushCharacterEngines(actor, deps);

  // Campaign Notes is a Demiplane *journal* entry, not an engine value, so it is
  // written through its own push (`exportCampaignNotes`), which opens its own
  // sync pause. Run it *after* the engine push has released the pause — nesting
  // the two pauses on one client would orphan the outer sync token and wedge the
  // debounce timer in a defer/re-arm loop.
  if (result.success) {
    const notes = characterSystem(actor).details.biography?.campaignNotes;
    if (typeof notes === "string") await deps.exportManager.exportCampaignNotes(actor, notes);
  }

  return result;
}

/**
 * Pushes every engine-backed field (combat resources, items, and character
 * details) in a single flush, wrapped in the cross-client sync pause so it
 * cannot race a concurrent import/push into an optimistic-concurrency conflict.
 */
export async function pushCharacterEngines(actor: Actor, deps: SyncFlowDeps): Promise<ExportResult> {
  // The manual/API path must not silently defer: `flush` reports fake success
  // when another sync is in flight (the debounced path retries via re-arm, but
  // there is no retry here — and a later import would suspend away the
  // buffered changes entirely). Wait out in-flight syncs (bounded) so the
  // push below really lands; fail honestly on timeout instead.
  if (!(await waitForSyncIdle(actor))) {
    return { success: false, error: "Timed out waiting for an in-flight sync to finish; nothing was pushed." };
  }
  // Re-arm the conflict warning so an explicit push always surfaces a conflict,
  // even if a prior background auto-push already warned and set the guard.
  clearConflictNotified(actor);
  const syncToken = await beginSyncPause(actor);
  try {
    queueCombatResourceChanges(deps.exportManager, actor);
    queueAllItemChanges(deps.exportManager, actor);
    queueAllDetailChanges(deps.exportManager, actor);
    const result = await deps.exportManager.flush(actor);
    if (result.success) {
      ui.notifications.info(`Pushed character data for "${actor.name}" to Demiplane.`);
    }
    // A conflict is recovered by the registered conflict handler
    // (handlePushConflict), which flush invokes: re-import at session mode or
    // higher, warn-only at story mode. The manual path adds no separate handling so the
    // two paths recover identically.
    return result;
  } finally {
    await endSyncPause(actor, syncToken);
  }
}

/**
 * Waits until no sync (own or remote) is in flight for the actor's character
 * (or the deadline passes). Campaign-notes edits trigger a floating journal
 * push that holds the sync mark for a second or two — pushing through it
 * would defer with fake success, so the manual path waits it out instead.
 * Uses isSyncActive (any pause) rather than isRemoteSyncActive: our own
 * overlapping syncs count as busy here.
 */
async function waitForSyncIdle(actor: Actor, timeoutMs = 15_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (isSyncActive(actor)) {
    if (Date.now() >= deadline) {
      debugLog(`[push] waitForSyncIdle timed out; proceeding anyway`);
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return true;
}

/**
 * Handles an optimistic-concurrency conflict (the Demiplane character changed on
 * the server since our last import) by warning the user instead of re-importing.
 *
 * A silent auto re-import used to run here, but it wiped and recreated the
 * imported items — discarding local session state the user cares about (spells
 * cast, ammo spent, HP). We now leave the actor untouched and tell the user to
 * re-import from Demiplane when convenient, warning that doing so overwrites
 * local changes. The conflict is also recorded as an export issue so the sync
 * indicator lights up until the next import clears it.
 *
 * Auto-pushes retry roughly every two seconds, so the warning is shown at most
 * once per conflict (guarded by the `conflictNotified` flag) to avoid spamming
 * the user; the next import re-baselines the character and re-arms the warning.
 */
export function notifyConflict(actor: Actor): void {
  const message =
    `"${actor.name}" was changed on Demiplane since your last import. Local changes were not pushed. ` +
    `Re-import from Demiplane when convenient — note that re-importing overwrites your local changes.`;
  addExportIssue(actor, message);

  if (hasNotifiedConflict(actor)) return;
  markConflictNotified(actor);
  ui.notifications.warn(message);
}

/**
 * Recovers from a push conflict, choosing between re-import and warn-only based
 * on the active write level.
 *
 * The concern that motivated warn-only is losing local *session* state (HP,
 * spells cast, ammo spent) to a silent re-import. But that state is only at risk
 * when it isn't being pushed: at story mode the module never writes it, so a
 * re-import would clobber unsynced session info. At session mode and above the
 * session info is pushed to Demiplane as it changes, so it already lives on
 * the server — a re-import pulls it right back. Only the handful of edits
 * still buffered in the current debounce window are lost (and the user is
 * looking right at the field they just changed), so an automatic re-import is
 * safe and keeps both sides consistent.
 *
 * Therefore: re-import when session state (HP, points, currency, spell slots,
 * inventory) is being written; otherwise warn and leave the actor untouched
 * for the user to re-import when convenient.
 */
export async function handlePushConflict(actor: Actor, deps: SyncFlowDeps): Promise<void> {
  if (canWriteSessionState(actor)) {
    await reimportActorOnConflict(actor, deps);
    return;
  }
  notifyConflict(actor);
}

/**
 * Re-imports an actor from Demiplane after a push conflict, refreshing both its
 * actor state and the stored `lastUpdated`/`engineSig` baseline (which resolves
 * the conflict). Only used when session state is being written, where session
 * info has already been pushed — see {@link handlePushConflict}.
 *
 * A warn toast explains *why* the character is being refreshed (a conflict);
 * the generic import start/complete toasts come from importLinkedCharacter.
 */
export async function reimportActorOnConflict(actor: Actor, deps: SyncFlowDeps): Promise<void> {
  const characterId = actor.getFlag(MODULE_ID, "characterId") as string | undefined;
  const token = game.settings.get(MODULE_ID, "demiplaneToken") as string | undefined;
  if (!characterId || !token) {
    ui.notifications.warn(`Unable to re-import "${actor.name}": missing character link or token.`);
    return;
  }
  ui.notifications.warn(
    `"${actor.name}" was changed on Demiplane since your last import — re-importing to stay in sync.`
  );
  await importLinkedCharacter(actor, characterId, token, deps, { wipe: "imported" });
}

/**
 * Clears any `syncActiveTokens` marks left on actors by a session that crashed
 * mid-sync, so they don't permanently block pushes for those characters.
 */
export async function recoverStaleSyncPauses(): Promise<void> {
  for (const actor of game.actors.contents) {
    const tokens = actor.getFlag(MODULE_ID, "syncActiveTokens") as string[] | undefined;
    if (Array.isArray(tokens) && tokens.length > 0) {
      await clearSyncPause(actor);
    }
  }
}
