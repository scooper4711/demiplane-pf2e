import { MODULE_ID, debugLog, syncClientToken, removeLegacyWorldToken } from "./core/index.js";

import { DemiplaneClient } from "@scooper4711/demiplane-api";
import {
  registerSettings,
  registerDemiplaneInfoButton,
  registerTitlebarDot,
  registerDirectoryIcon,
  buildConnectToDemiplaneOption,
  buildDisconnectFromDemiplaneOption,
  buildUpdateFromDemiplaneOption,
  canImportCharacters,
  onImportButtonClick,
  registerModuleApi,
} from "./ui/index.js";
import { ImportOrchestrator } from "./import/index.js";
import { ExportManager, HookManager } from "./export/index.js";

import { registerDemiplaneMappingTemplates, registerMappingSyncHook } from "./mapping/index.js";
import { reconcileDuplicateLink, registerSyncNotice, isWritingEnabled, WRITE_LEVEL_SETTING } from "./sync/index.js";
import {
  disconnectLinkedCharacter,
  exportLinkedCharacter,
  importLinkedCharacter,
  recoverStaleSyncPauses,
  handlePushConflict,
} from "./flows/index.js";

import type { DisconnectCharacterFn, ExportCharacterFn, ImportCharacterFn, SyncFlowDeps } from "./flows/index.js";

let client: DemiplaneClient;
let importOrchestrator: ImportOrchestrator;
let exportManager: ExportManager;
let hookManager: HookManager;

// Bound flow functions. They read the singletons at call time (hooks fire
// after `initializeModule` assigns them), so registration order doesn't matter.
const importFn: ImportCharacterFn = (actor, characterId, token, options) =>
  importLinkedCharacter(actor, characterId, token, flowDeps(), options);
const exportFn: ExportCharacterFn = (actor) => exportLinkedCharacter(actor, flowDeps());
const disconnectFn: DisconnectCharacterFn = (actor) => disconnectLinkedCharacter(actor, flowDeps());

function flowDeps(): SyncFlowDeps {
  return { exportManager, importOrchestrator };
}

Hooks.once("init", () => {
  registerDemiplaneMappingTemplates();
  debugLog(`Initializing Demiplane PF2e Sync`);
  registerSettings();
});

Hooks.once("ready", async () => {
  await initializeModule();
});

async function initializeModule(): Promise<void> {
  debugLog(`Ready`);

  client = new DemiplaneClient();
  // Seed the client from the setting. Import and push both reconcile the client
  // just-in-time (see token-source.ts), so this is a convenience, not the only
  // chance to authenticate.
  syncClientToken(client);

  importOrchestrator = new ImportOrchestrator(client);
  exportManager = new ExportManager(client);
  // On a push conflict, recover based on the write level: re-import when session
  // info (HP/quantity/equipped/cast) is being pushed and therefore already lives on
  // Demiplane, or warn-only at story mode where a silent re-import would
  // clobber unsynced local session state. See handlePushConflict.
  exportManager.setOnConflictHandler((actor) => handlePushConflict(actor, flowDeps()));
  hookManager = new HookManager(exportManager);

  hookManager.register();
  registerSyncNotice();
  registerDuplicateLinkGuard();
  registerDemiplaneInfoButton(importFn, exportFn);
  registerTitlebarDot();
  registerDirectoryIcon(importFn, exportFn);

  // Recover from a previous session that crashed mid-sync, which would otherwise
  // leave a stale sync mark blocking all pushes for the affected character.
  recoverStaleSyncPauses();

  registerTokenSyncHooks();
  void removeSharedToken();
  registerMappingSyncHook();
  registerModuleApi(importFn, exportFn);

  debugLog(`API registered`);

  // Show the pre-release warning last and do NOT await it: initialization
  // (client, orchestrator, hook manager, module API) must be complete before
  // the user can act, so an import started while the dialog is still open runs
  // against fully-wired singletons instead of half-initialized ones. Only
  // applies once writing to Demiplane is enabled (any level other than "read-only").
  if (isWritingEnabled() && isPreReleaseVersion(game.modules.get(MODULE_ID)?.version)) {
    void showPreReleaseWarning();
  }
}

/**
 * Keeps the client token in sync when the setting changes, and re-shows the
 * pre-release warning whenever auto-sync is switched on.
 */
/**
 * Backstop for the duplicate-link problem: native Foundry operations (JSON
 * import, Duplicate, copy/paste, compendium import, backup restore) copy the
 * `characterId` flag onto a second actor without running the module's link code.
 * These hooks detect that and unlink the arriving copy so two actors never push
 * to the same Demiplane character. createActor/updateActor fire on the GM
 * client, so the repair runs once, there.
 */
function registerDuplicateLinkGuard(): void {
  Hooks.on("createActor", ((actor: Actor) => {
    void reconcileDuplicateLink(actor);
  }) as (...args: unknown[]) => void);
  Hooks.on("updateActor", ((actor: Actor, changes: Record<string, unknown>) => {
    // Only react when the module's flags were part of the update, so we don't
    // scan on every unrelated actor edit.
    const flags = changes.flags as Record<string, unknown> | undefined;
    if (!flags || !(MODULE_ID in flags)) return;
    void reconcileDuplicateLink(actor);
  }) as (...args: unknown[]) => void);
}

/**
 * Deletes the shared token older versions kept as a world setting (visible to
 * every client), moving it into this GM's browser, and tells the GM that each
 * player now enters their own token.
 */
async function removeSharedToken(): Promise<void> {
  try {
    if (await removeLegacyWorldToken()) {
      ui.notifications.info(
        "Demiplane PF2e Sync: the shared Demiplane token was removed and kept in this browser only. " +
          "Each player now enters their own token in Module Settings."
      );
    }
  } catch (error) {
    debugLog(`[token] removing the shared token failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function registerTokenSyncHooks(): void {
  // The token is client-scoped, so changes fire clientSettingChanged rather
  // than updateSetting.
  Hooks.on("clientSettingChanged", ((key: string) => {
    if (key === `${MODULE_ID}.demiplaneToken`) syncClientToken(client);
  }) as (...args: unknown[]) => void);

  Hooks.on("updateSetting", ((setting: { key: string }) => {
    // The pre-release warning is tied to writing being enabled. Show it whenever
    // the write level changes to a value that permits writing, so users are
    // re-warned before writing.
    if (
      setting.key === `${MODULE_ID}.${WRITE_LEVEL_SETTING}` &&
      isWritingEnabled() &&
      isPreReleaseVersion(game.modules.get(MODULE_ID)?.version)
    ) {
      showPreReleaseWarning();
    }
  }) as (...args: unknown[]) => void);
}

// Add "Import Demiplane Character" button to the Actors sidebar
Hooks.on("renderActorDirectory", (_app: unknown, html: HTMLElement) => {
  const actionButtons = html.querySelector(".action-buttons");
  if (!actionButtons || actionButtons.querySelector(".demiplane-import-btn")) return;

  // Only GMs (including Assistant GMs) or users able to create actors may import.
  if (!canImportCharacters(game.user)) return;

  const button = document.createElement("button");
  button.type = "button";
  button.className = "demiplane-import-btn";
  button.innerHTML = `<i class="fa-solid fa-download" inert></i><span>Import Demiplane Character</span>`;

  button.addEventListener("click", () => void onImportButtonClick(importFn));

  actionButtons.appendChild(button);
});

/**
 * Whether the pre-release warning applies to this build. Release builds have
 * the `#{VERSION}#` placeholder replaced with a plain version number, so the
 * dialog is only shown for beta versions and unreplaced development builds.
 */
export function isPreReleaseVersion(version: string | null | undefined): boolean {
  if (!version) return false;
  return version === "#{VERSION}#" || version.toLowerCase().includes("beta");
}

function showPreReleaseWarning(): Promise<void> {
  return foundry.applications.api.DialogV2.prompt({
    window: { title: "Demiplane PF2e Sync — Pre-Release Warning" },
    content: `
      <p><strong>This module is pre-release software and should only be used for testing.</strong></p>
      <p>Using this module can result in data loss for the Foundry Actor, the Demiplane character, or both.</p>
      <p>Please ensure you have backups before proceeding.</p>
    `,
    ok: { label: "I Understand" },
  }).then(() => undefined);
}

// Add "Update from Demiplane" to actor right-click context menu
// Parameter types are inferred from the hook registry: v14 passes the directory
// application (not its markup) plus the mutable context menu entries.
Hooks.on("getActorContextOptions", ((_directory: unknown, menuItems: unknown) => {
  if (!Array.isArray(menuItems)) return;
  menuItems.push(
    buildUpdateFromDemiplaneOption(importFn),
    buildConnectToDemiplaneOption(importFn),
    buildDisconnectFromDemiplaneOption(disconnectFn)
  );
}) as (...args: unknown[]) => void);
