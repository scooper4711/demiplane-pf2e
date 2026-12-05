import { MODULE_ID } from "../core/index.js";
import { isWritingEnabled, getLinkedCharacterId, levelWrites, type WriteLevel } from "../sync/index.js";

/**
 * Whether the pre-release warning applies to this build. Release builds have
 * the `#{VERSION}#` placeholder replaced with a plain version number, so the
 * dialog is only shown for beta versions, local development builds (the bare
 * placeholder) and `unreleased-<commit>` builds from `npm run deploy:server`.
 */
export function isPreReleaseVersion(version: string | null | undefined): boolean {
  if (!version) return false;
  const lower = version.toLowerCase();
  return version === "#{VERSION}#" || lower.includes("beta") || lower.startsWith("unreleased");
}

/**
 * Shows the warning at start-up when any linked character this user can act
 * for writes to Demiplane. Not awaited by the caller: initialization must
 * finish before the user can act on anything the dialog sits over.
 */
export function warnAtStartup(): void {
  if (!isThisBuildPreRelease()) return;
  if (game.actors?.contents.some(writesForCurrentUser)) void showPreReleaseWarning();
}

/**
 * Shows the warning when a character goes from writing nothing to writing
 * something: linking at a writing level, or raising a level from Read-only.
 */
export function warnOnLevelChange(previous: WriteLevel, next: WriteLevel): void {
  if (levelWrites(previous) || !levelWrites(next)) return;
  if (isThisBuildPreRelease()) void showPreReleaseWarning();
}

function isThisBuildPreRelease(): boolean {
  return isPreReleaseVersion(game.modules.get(MODULE_ID)?.version);
}

function writesForCurrentUser(actor: Actor): boolean {
  if (!getLinkedCharacterId(actor) || !isWritingEnabled(actor)) return false;
  const user = game.user;
  if (!user) return false;
  return user.isGM || actor.testUserPermission(user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER);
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
