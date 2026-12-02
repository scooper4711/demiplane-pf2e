import { MODULE_ID } from "../core/index.js";
import type { DisconnectCharacterFn, ImportCharacterFn } from "../flows/index.js";
import { isSyncActive } from "../sync/index.js";
import { canConnectToDemiplane, connectActorToDemiplane } from "./connect-flow.js";
import { escapeHtml } from "./html.js";
import { ensureWorkingToken } from "./token-dialog.js";

/**
 * The actor directory context-menu option ("Update from Demiplane"), extracted
 * from the module entrypoint so its visibility rules and click flow are
 * unit-testable.
 */

export interface ActorContextOption {
  label: string;
  icon: string;
  /**
   * Extra CSS classes for the rendered `<li>`. Foundry reads `classes` but has
   * no native `disabled` for context entries, so the greyed look comes from
   * our own stylesheet (`.demiplane-sync-disabled`) paired with the click
   * guard below.
   */
  classes?: string;
  visible: (li: HTMLElement) => boolean;
  onClick: (event: PointerEvent, li: HTMLElement) => Promise<void>;
}

/** True when the user may open the sync dialog (GMs and owners, mirroring the header button). */
export function canOpenSyncDialog(actor: Actor, user: User | null | undefined): boolean {
  if (!actor.getFlag(MODULE_ID, "characterId")) return false;
  if (!user) return false;
  return Boolean(user.isGM || actor.testUserPermission(user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER));
}

function actorForEntry(li: HTMLElement): Actor | undefined {
  return game.actors.get(li.dataset.entryId ?? "", { strict: false });
}

/**
 * An entry for linked actors, shown to GMs and owners and grayed (not hidden)
 * while a sync is in flight for the actor.
 */
function linkedActorOption(label: string, icon: string, onClick: ActorContextOption["onClick"]): ActorContextOption {
  // Foundry reads `classes` off this shared object at menu render, *after*
  // calling `visible(li)` — so `visible` refreshes it as a side effect (the
  // only per-open, per-target hook point available). A context menu shows one
  // entry at a time, so the shared write cannot leak across entries.
  const option: ActorContextOption = {
    label,
    icon,
    // The menu is rebuilt on every right-click, so this is always fresh.
    classes: "",
    visible: (li: HTMLElement) => {
      const actor = actorForEntry(li);
      if (!actor) return false;
      const eligible = canOpenSyncDialog(actor, game.user);
      option.classes = eligible && isSyncActive(actor) ? "demiplane-sync-disabled" : "";
      return eligible;
    },
    onClick,
  };
  return option;
}

export function buildUpdateFromDemiplaneOption(importCharacter: ImportCharacterFn): ActorContextOption {
  return linkedActorOption("Update from Demiplane", `<i class="fas fa-sync"></i>`, async (_event, li) => {
    // `onClick` receives (event, target) — the reverse of the deprecated `callback`.
    const actor = actorForEntry(li);
    const characterId = actor?.getFlag(MODULE_ID, "characterId");
    if (!actor || typeof characterId !== "string") return;

    // Silent backstop: the entry is already greyed and pointer-transparent
    // while syncing (see classes + module.css), so this only fires if CSS
    // failed to load. A second import of the same actor would race the
    // first (concurrent wipes, interleaved pushes), so refuse without noise.
    if (isSyncActive(actor)) return;

    const token = await ensureWorkingToken();
    if (!token) return;

    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Update from Demiplane" },
      content: `<p>This will delete all imported items on <strong>${escapeHtml(actor.name)}</strong> and re-import from Demiplane.</p><p>Manually added items will be preserved.</p>`,
    });
    if (!confirmed) return;

    // Start ("importing, don't modify…") and completion/error toasts come from
    // importLinkedCharacter, shared by every import path.
    await importCharacter(actor, characterId, token, { wipe: "imported" });
  });
}

/**
 * "Disconnect from Demiplane": the actor keeps its items but stops syncing.
 * Connecting it again goes through "Connect to Demiplane", which warns that
 * everything on it will be replaced.
 */
export function buildDisconnectFromDemiplaneOption(disconnect: DisconnectCharacterFn): ActorContextOption {
  return linkedActorOption("Disconnect from Demiplane", `<i class="fas fa-link-slash"></i>`, async (_event, li) => {
    const actor = actorForEntry(li);
    if (!actor?.getFlag(MODULE_ID, "characterId")) return;
    // Disconnecting mid-import would leave the import writing to an unlinked actor.
    if (isSyncActive(actor)) return;

    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Disconnect from Demiplane" },
      content: buildDisconnectContent(actor),
      yes: { label: "Disconnect", icon: "fa-solid fa-link-slash" },
      no: { label: "Cancel", default: true },
    });
    if (confirmed !== true) return;

    await disconnect(actor);
    ui.notifications.info(`"${actor.name}" is no longer connected to Demiplane. Everything on it stays.`);
  });
}

export function buildDisconnectContent(actor: Actor): string {
  const name = escapeHtml(actor.name);
  return `
    <p>Disconnect <strong>${name}</strong> from Demiplane?</p>
    <p>Everything on ${name} stays as it is, but changes no longer sync in either direction.</p>
    <p>To connect it again, use <strong>Connect to Demiplane</strong>. That replaces everything on ${name}
      with the character from Demiplane.</p>`;
}

/**
 * "Connect to Demiplane" for a player character that isn't linked yet, shown
 * to its owners (players and GMs). See connect-flow.ts.
 */
export function buildConnectToDemiplaneOption(importCharacter: ImportCharacterFn): ActorContextOption {
  return {
    label: "Connect to Demiplane",
    icon: `<i class="fas fa-link"></i>`,
    visible: (li: HTMLElement) => {
      const actor = actorForEntry(li);
      return actor !== undefined && canConnectToDemiplane(actor, game.user);
    },
    onClick: async (_event: PointerEvent, li: HTMLElement) => {
      const actor = actorForEntry(li);
      if (!actor || !canConnectToDemiplane(actor, game.user)) return;
      await connectActorToDemiplane(actor, importCharacter);
    },
  };
}
