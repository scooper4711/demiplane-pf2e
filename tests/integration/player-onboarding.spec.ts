import { test, expect, type Page } from "@playwright/test";
import { deleteAllActors, loginAsGamemaster, loginAsPlayer, stopCoverage, waitForSyncRelease } from "./helpers.js";

/**
 * Live checks for the two promises of player onboarding:
 *
 * - Read before delete: an update with a token Demiplane rejects, or for a
 *   character it can't return, leaves every item on the actor untouched.
 * - Connect to Demiplane: a player connects a PC they own, that already has
 *   a hand-added item, through the real context menu and dialogs, picking its
 *   write level in the same dialog as the address, and ends up with the
 *   Demiplane character in its place at that level.
 * - Disconnect from Demiplane: the PC keeps its items but forgets its write
 *   level, and connecting it again starts at Read-only and warns that the
 *   items will be replaced.
 */
const VALEROS_UUID = process.env.VALEROS_L5_UUID ?? "a5884413-857f-444c-a5d6-24d819632c8a";
const DEMIPLANE_TOKEN = process.env.DEMIPLANE_TOKEN ?? "";
const MODULE_ID = "demiplane-pf2e";
const SHEET = "https://app.demiplane.com/nexus/pathfinder2e/character-sheet";
const UNKNOWN_UUID = "00000000-0000-4000-8000-000000000000";
const GARBAGE_TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJub2JvZHkifQ.bm90LWEtcmVhbC1zaWduYXR1cmU";

test.describe("Player onboarding", () => {
  test.skip(!DEMIPLANE_TOKEN, "DEMIPLANE_TOKEN env var required");
  test.describe.configure({ mode: "serial" });

  test("a failed read deletes nothing", async ({ browser }) => {
    const page = await browser.newPage();
    await loginAsGamemaster(page);
    await deleteAllActors(page);

    const actorId = await importValeros(page);
    await waitForSyncRelease(page, VALEROS_UUID);
    const before = await itemIds(page, actorId);
    expect(before.length).toBeGreaterThan(10);

    const rejected = await updateWith(page, actorId, GARBAGE_TOKEN);
    expect(rejected.aborted).toBe(true);
    await waitForSyncRelease(page, VALEROS_UUID);
    expect(await itemIds(page, actorId)).toEqual(before);

    // A character this account can't read: relink the same actor to a UUID
    // Demiplane doesn't have, then update with the good token.
    await setLink(page, actorId, UNKNOWN_UUID);
    const missing = await updateWith(page, actorId, DEMIPLANE_TOKEN);
    expect(missing.aborted).toBe(true);
    await waitForSyncRelease(page, UNKNOWN_UUID);
    expect(await itemIds(page, actorId)).toEqual(before);

    await stopCoverage(page, "player-onboarding-safety");
    await page.close();
  });

  test("a player connects their own PC and it is replaced", async ({ browser }) => {
    const gm = await browser.newPage();
    await loginAsGamemaster(gm);
    await deleteAllActors(gm);
    // Without saved mappings the player's import has to resolve every item
    // itself, which once tried to save the mappings and failed: only a GM may
    // change world settings.
    const savedMappings = await clearMappings(gm);
    const actorId = await createPlayerOwnedPc(gm);

    const player = await browser.newPage();
    await loginAsPlayer(player);
    await openActorsTab(player);

    const entry = player.locator(`[data-entry-id="${actorId}"]`).first();
    await expect(entry).toBeVisible();
    await entry.click({ button: "right" });
    await player.locator("#context-menu li", { hasText: "Connect to Demiplane" }).click();

    const linkPrompt = player.locator(".application.dialog", { has: player.locator('input[name="characterLink"]') });
    await linkPrompt.locator('input[name="characterLink"]').fill(`${SHEET}/${VALEROS_UUID}?tab=feats`);
    // The write level is chosen in the same dialog: Read-only until changed,
    // with a hint that follows the selection.
    const level = linkPrompt.locator('select[name="writeLevel"]');
    await expect(level).toHaveValue("read-only");
    await expect(linkPrompt.locator(".demiplane-write-level-hint")).toContainText("Nothing is written");
    await level.selectOption("story");
    await expect(linkPrompt.locator(".demiplane-write-level-hint")).toContainText("Biography and appearance");
    await linkPrompt.locator("button[data-action='ok']").click();

    const confirm = player.locator(".application.dialog", { hasText: "will be deleted" });
    await expect(confirm).toBeVisible({ timeout: 30_000 });
    await expect(confirm).toContainText("Valeros");
    await expect(confirm).toContainText("Hand-made Rope");
    await confirm.locator("button[data-action='yes']").click();
    // Linking at a level that writes, on a dev build, raises the warning.
    await acceptPreReleaseWarning(player);

    // The start toast says "until the import completes"; wait for the finish one.
    await expect(player.locator("#notifications li", { hasText: /^Import of .* complete/ })).toBeVisible({
      timeout: 180_000,
    });
    const result = await player.evaluate(
      ({ id, moduleId }) => {
        // @ts-expect-error Foundry global
        const actor = game.actors.get(id);
        return {
          link: actor.getFlag(moduleId, "characterId") as string,
          writeLevel: actor.getFlag(moduleId, "writeLevel") as string,
          names: [...actor.items].map((i: { name: string }) => i.name),
          name: actor.name as string,
        };
      },
      { id: actorId, moduleId: MODULE_ID }
    );
    expect(result.link).toBe(VALEROS_UUID);
    expect(result.writeLevel).toBe("story");
    expect(result.names).not.toContain("Hand-made Rope");
    expect(result.name).toMatch(/Valeros/);

    // Disconnect keeps everything; connecting again warns about replacing it.
    await waitForSyncRelease(player, VALEROS_UUID);
    const itemsBefore = await itemIds(player, actorId);
    await entry.click({ button: "right" });
    await player.locator("#context-menu li", { hasText: "Disconnect from Demiplane" }).click();
    const disconnect = player.locator(".application.dialog", { hasText: "Disconnect" });
    await expect(disconnect).toContainText("replaces everything");
    await disconnect.locator("button[data-action='yes']").click();
    // Disconnect clears each link flag in its own round trip (the write level is
    // one more), so on a slow run it can outlast the 5 s default.
    await expect(player.locator("#notifications li", { hasText: "no longer connected" })).toBeVisible({
      timeout: 30_000,
    });
    expect(await linkOf(player, actorId)).toBeUndefined();
    expect(await writeLevelOf(player, actorId)).toBeUndefined();
    expect(await itemIds(player, actorId)).toEqual(itemsBefore);

    await entry.click({ button: "right" });
    await player.locator("#context-menu li", { hasText: "Connect to Demiplane" }).click();
    const relink = player.locator(".application.dialog", { has: player.locator('input[name="characterLink"]') });
    await expect(relink.locator('select[name="writeLevel"]')).toHaveValue("read-only");
    await relink.locator('input[name="characterLink"]').fill(VALEROS_UUID);
    await relink.locator("button[data-action='ok']").click();
    const warning = player.locator(".application.dialog", { hasText: "will be deleted" });
    await expect(warning).toBeVisible({ timeout: 30_000 });
    await warning.locator("button[data-action='no']").click();
    expect(await linkOf(player, actorId)).toBeUndefined();
    expect(await itemIds(player, actorId)).toEqual(itemsBefore);

    // The actor is unlinked now, so there is no sync left to wait for.
    await stopCoverage(player, "player-onboarding-connect");
    await deleteAllActors(gm);
    await restoreMappings(gm, savedMappings);
    await player.close();
    await gm.close();
  });
});

/** Dismisses the pre-release warning a dev build shows when a character starts writing. */
async function acceptPreReleaseWarning(page: Page): Promise<void> {
  const warning = page.locator(".application.dialog", { hasText: "Pre-Release Warning" });
  await expect(warning).toBeVisible({ timeout: 30_000 });
  await warning.locator("button[data-action='ok']").click();
  await expect(warning).toHaveCount(0);
}

/** The actor's `writeLevel` flag, or undefined when it has none. */
async function writeLevelOf(page: Page, actorId: string): Promise<string | undefined> {
  return page.evaluate(
    ({ id, moduleId }) =>
      // @ts-expect-error Foundry global
      game.actors.get(id).getFlag(moduleId, "writeLevel") as string | undefined,
    { id: actorId, moduleId: MODULE_ID }
  );
}

async function importValeros(page: Page): Promise<string> {
  return page.evaluate(
    async ({ characterId, token, moduleId }) => {
      // @ts-expect-error Foundry global
      const actor = await Actor.create({ name: "Onboarding Safety", type: "character" });
      await actor.setFlag(moduleId, "characterId", characterId);
      // @ts-expect-error Foundry global
      await game.modules.get(moduleId).api.importCharacter(actor, { token });
      return actor.id as string;
    },
    { characterId: VALEROS_UUID, token: DEMIPLANE_TOKEN, moduleId: MODULE_ID }
  );
}

async function updateWith(page: Page, actorId: string, token: string): Promise<{ aborted: boolean }> {
  return page.evaluate(
    async ({ id, token: t, moduleId }) => {
      // @ts-expect-error Foundry global
      const actor = game.actors.get(id);
      // @ts-expect-error Foundry global
      const summary = await game.modules.get(moduleId).api.importCharacter(actor, { token: t, wipe: true });
      return { aborted: summary?.aborted === true };
    },
    { id: actorId, token, moduleId: MODULE_ID }
  );
}

async function itemIds(page: Page, actorId: string): Promise<string[]> {
  return page.evaluate((id) => {
    // @ts-expect-error Foundry global
    return [...game.actors.get(id).items].map((i: { id: string }) => i.id).sort();
  }, actorId);
}

const MAPPING_SETTINGS = [
  "slugMappingsAncestry",
  "slugMappingsHeritage",
  "slugMappingsBackground",
  "slugMappingsClass",
  "slugMappingsFeat",
  "slugMappingsEquipment",
  "slugMappingsSpell",
];

/** Empties the GM's mapping tables, returning what they held. */
async function clearMappings(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(
    async ({ keys, moduleId }) => {
      const saved: Record<string, unknown> = {};
      for (const key of keys) {
        // @ts-expect-error Foundry global
        saved[key] = game.settings.get(moduleId, key);
        // @ts-expect-error Foundry global
        await game.settings.set(moduleId, key, {});
      }
      return saved;
    },
    { keys: MAPPING_SETTINGS, moduleId: MODULE_ID }
  );
}

async function restoreMappings(page: Page, saved: Record<string, unknown>): Promise<void> {
  await page.evaluate(
    async ({ values, moduleId }) => {
      for (const [key, value] of Object.entries(values)) {
        // @ts-expect-error Foundry global
        await game.settings.set(moduleId, key, value);
      }
    },
    { values: saved, moduleId: MODULE_ID }
  );
}

async function linkOf(page: Page, actorId: string): Promise<string | undefined> {
  return page.evaluate(
    ({ id, moduleId }) => {
      // @ts-expect-error Foundry global
      return game.actors.get(id).getFlag(moduleId, "characterId") as string | undefined;
    },
    { id: actorId, moduleId: MODULE_ID }
  );
}

async function setLink(page: Page, actorId: string, characterId: string): Promise<void> {
  await page.evaluate(
    async ({ id, cid, moduleId }) => {
      // @ts-expect-error Foundry global
      await game.actors.get(id).setFlag(moduleId, "characterId", cid);
    },
    { id: actorId, cid: characterId, moduleId: MODULE_ID }
  );
}

/** A blank-ish PC owned by the test player, with one hand-added item. */
async function createPlayerOwnedPc(page: Page): Promise<string> {
  return page.evaluate(async () => {
    // @ts-expect-error Foundry global
    const player = game.users.find((u: { isGM: boolean }) => !u.isGM);
    // @ts-expect-error Foundry global
    const actor = await Actor.create({
      name: "Player Hero",
      type: "character",
      // @ts-expect-error Foundry global
      ownership: { default: 0, [player.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER },
    });
    await actor.createEmbeddedDocuments("Item", [{ name: "Hand-made Rope", type: "equipment" }]);
    return actor.id as string;
  });
}

/** Closes the welcome journal a new user sees, then shows the Actors tab. */
async function openActorsTab(page: Page): Promise<void> {
  await page.evaluate(async () => {
    // @ts-expect-error Foundry global
    for (const app of foundry.applications.instances.values()) {
      if (app.options?.window?.frame !== false && app.id !== "sidebar") await app.close?.();
    }
    // @ts-expect-error Foundry global
    for (const app of Object.values(ui.windows ?? {})) await (app as { close: () => Promise<void> }).close();
  });
  await page.evaluate(() => {
    // @ts-expect-error Foundry global
    ui.sidebar.expand();
    // @ts-expect-error Foundry global
    ui.sidebar.changeTab("actors", "primary");
  });
}
