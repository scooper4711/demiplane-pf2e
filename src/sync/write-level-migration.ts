import { MODULE_ID, debugLog } from "../core/index.js";
import { getLinkedCharacterId } from "./actor-link.js";
import {
  DEFAULT_WRITE_LEVEL,
  WRITE_LEVEL_FLAG,
  WRITE_LEVEL_LABELS,
  WRITE_LEVEL_SETTING,
  isWriteLevel,
  levelWrites,
  setWriteLevel,
  type WriteLevel,
} from "./write-level.js";

/**
 * Moves the retired world-wide write level onto each linked character, so a
 * world upgraded from a version with the world setting keeps syncing the way
 * it did. Runs on the active GM only (players can't write the world setting).
 *
 * Re-running is safe: characters that already have a level are skipped, and
 * the world setting is reset only after every character was stamped, so a
 * failure partway is finished on the next load.
 *
 * @returns How many characters were given the old level.
 */
export async function migrateWorldWriteLevel(): Promise<number> {
  if (!isFirstActiveGM()) return 0;
  const level = readRetiredWorldLevel();
  if (!levelWrites(level)) return 0;

  const actors = (game.actors?.contents ?? []).filter(needsLevel);
  for (const actor of actors) await setWriteLevel(actor, level);
  await game.settings.set(MODULE_ID, WRITE_LEVEL_SETTING, DEFAULT_WRITE_LEVEL);

  debugLog(`[write-level] moved world level "${level}" onto ${String(actors.length)} character(s)`);
  if (actors.length > 0) notifyMigrated(level, actors.length);
  return actors.length;
}

/** Whether this client is the one GM that runs the move (first active GM by id). */
function isFirstActiveGM(): boolean {
  const me = game.user;
  if (!me?.isGM) return false;
  const gmIds = (game.users?.filter((user) => user.active && user.isGM) ?? [])
    .map((user) => user.id ?? "")
    .sort((a, b) => a.localeCompare(b));
  return gmIds[0] === me.id;
}

function readRetiredWorldLevel(): WriteLevel {
  const raw = game.settings.get(MODULE_ID, WRITE_LEVEL_SETTING);
  return isWriteLevel(raw) ? raw : DEFAULT_WRITE_LEVEL;
}

function needsLevel(actor: Actor): boolean {
  return Boolean(getLinkedCharacterId(actor)) && actor.getFlag(MODULE_ID, WRITE_LEVEL_FLAG) === undefined;
}

function notifyMigrated(level: WriteLevel, count: number): void {
  const characters = count === 1 ? "1 linked character" : `${String(count)} linked characters`;
  ui.notifications.info(
    `Demiplane PF2e Sync: the write level is now set per character. ${characters} kept the world's ` +
      `"${WRITE_LEVEL_LABELS[level]}" level. Change it in each character's Demiplane window.`
  );
}
