import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getWriteLevel,
  canWrite,
  canWriteBiography,
  canWriteLanguages,
  canWriteOrganizedPlayId,
  canWriteCampaignNotes,
  canWriteHitPoints,
  canWriteHeroPoints,
  canWriteFocusPoints,
  canWriteCurrency,
  canWriteSpellSlots,
  canWriteInventoryQuantity,
  canWriteInventoryEquipped,
  canWriteInventoryContainer,
  canSoftDeleteInventory,
  canDeleteInventory,
  isWritingEnabled,
  canWriteSessionState,
  shouldSkipZeroQuantityItems,
  DEFAULT_WRITE_LEVEL,
  CAPABILITY_MIN_LEVEL,
  WRITE_LEVEL_FLAG,
  isWriteLevel,
  levelWrites,
  setWriteLevel,
} from "../../src/sync/write-level.js";

/** The value the actor's `writeLevel` flag holds. */
let settingValue: unknown;

/** A character whose `writeLevel` flag reads `settingValue`. */
const actor = {
  getFlag: (_module: string, key: string) => (key === WRITE_LEVEL_FLAG ? settingValue : undefined),
  setFlag: vi.fn((_module: string, _key: string, value: unknown) => {
    settingValue = value;
    return Promise.resolve();
  }),
} as unknown as Actor;

describe("write-level", () => {
  beforeEach(() => {
    settingValue = undefined;
  });

  describe("getWriteLevel", () => {
    it("returns the stored level", () => {
      settingValue = "session";
      expect(getWriteLevel(actor)).toBe("session");
    });

    it("falls back to the safe default for an unset or unknown value", () => {
      settingValue = undefined;
      expect(getWriteLevel(actor)).toBe(DEFAULT_WRITE_LEVEL);
      settingValue = "garbage";
      expect(getWriteLevel(actor)).toBe(DEFAULT_WRITE_LEVEL);
      // Legacy tier names are unknown now and fall back too (no migration).
      settingValue = "text-quantity-delete";
      expect(getWriteLevel(actor)).toBe(DEFAULT_WRITE_LEVEL);
      expect(DEFAULT_WRITE_LEVEL).toBe("read-only");
    });
  });

  describe("capability predicates", () => {
    it.each([
      ["read-only", false, false, false],
      ["story", true, false, false],
      ["session", true, true, false],
      ["full", true, true, true],
    ])("maps story/session/delete capabilities at level %s", (level, story, session, deletes) => {
      settingValue = level;
      // Story capabilities share one level …
      expect(canWriteBiography(actor)).toBe(story);
      expect(canWriteLanguages(actor)).toBe(story);
      expect(canWriteOrganizedPlayId(actor)).toBe(story);
      expect(canWriteCampaignNotes(actor)).toBe(story);
      // … session capabilities share the next …
      expect(canWriteHitPoints(actor)).toBe(session);
      expect(canWriteHeroPoints(actor)).toBe(session);
      expect(canWriteFocusPoints(actor)).toBe(session);
      expect(canWriteCurrency(actor)).toBe(session);
      expect(canWriteSpellSlots(actor)).toBe(session);
      expect(canWriteInventoryQuantity(actor)).toBe(session);
      expect(canWriteInventoryEquipped(actor)).toBe(session);
      expect(canWriteInventoryContainer(actor)).toBe(session);
      expect(canSoftDeleteInventory(actor)).toBe(session);
      // … and hard deletes sit at the top.
      expect(canDeleteInventory(actor)).toBe(deletes);
    });

    it("exposes the generic canWrite(actor, capability) behind every predicate", () => {
      settingValue = "session";
      expect(canWrite(actor, "biography")).toBe(canWriteBiography(actor));
      expect(canWrite(actor, "hit-points")).toBe(canWriteHitPoints(actor));
      expect(canWrite(actor, "inventory-quantity")).toBe(canWriteInventoryQuantity(actor));
      expect(canWrite(actor, "inventory-delete")).toBe(canDeleteInventory(actor));
    });

    it("treats an unknown value as the safe default (no writing)", () => {
      settingValue = "garbage";
      expect(canWriteBiography(actor)).toBe(false);
      expect(canWriteHitPoints(actor)).toBe(false);
      expect(canDeleteInventory(actor)).toBe(false);
      expect(isWritingEnabled(actor)).toBe(false);
      expect(canWriteSessionState(actor)).toBe(false);
    });

    it("isWritingEnabled is true at any level above read-only", () => {
      for (const level of ["story", "session", "full"] as const) {
        settingValue = level;
        expect(isWritingEnabled(actor)).toBe(true);
      }
      settingValue = "read-only";
      expect(isWritingEnabled(actor)).toBe(false);
    });

    it("canWriteSessionState is true when any session-state capability is permitted", () => {
      settingValue = "read-only";
      expect(canWriteSessionState(actor)).toBe(false);
      settingValue = "story";
      expect(canWriteSessionState(actor)).toBe(false);
      settingValue = "session";
      expect(canWriteSessionState(actor)).toBe(true);
      settingValue = "full";
      expect(canWriteSessionState(actor)).toBe(true);
    });

    it("keeps every capability mapped so a move is a one-line change", () => {
      expect(Object.keys(CAPABILITY_MIN_LEVEL).sort()).toEqual(
        [
          "biography",
          "languages",
          "organized-play",
          "campaign-notes",
          "hit-points",
          "hero-points",
          "focus-points",
          "currency",
          "spell-slots",
          "inventory-quantity",
          "inventory-equipped",
          "inventory-container",
          "inventory-soft-delete",
          "inventory-delete",
        ].sort()
      );
    });
  });

  describe("shouldSkipZeroQuantityItems", () => {
    it("is true only at exactly the session tier", () => {
      settingValue = "session";
      expect(shouldSkipZeroQuantityItems(actor)).toBe(true);
    });

    it.each(["read-only", "story", "full"])("is false at %s", (level) => {
      settingValue = level;
      expect(shouldSkipZeroQuantityItems(actor)).toBe(false);
    });
  });

  describe("setWriteLevel", () => {
    it("stores the level in the actor's writeLevel flag", async () => {
      await setWriteLevel(actor, "story");
      expect(actor.setFlag).toHaveBeenCalledWith("demiplane-pf2e", WRITE_LEVEL_FLAG, "story");
      expect(getWriteLevel(actor)).toBe("story");
    });
  });

  describe("isWriteLevel", () => {
    it.each(["read-only", "story", "session", "full"])("accepts %s", (level) => {
      expect(isWriteLevel(level)).toBe(true);
    });

    it.each([undefined, 3, "", "garbage", "toString"])("rejects %s", (value) => {
      expect(isWriteLevel(value)).toBe(false);
    });
  });

  describe("levelWrites", () => {
    it("is false only at read-only", () => {
      expect(levelWrites("read-only")).toBe(false);
      expect(levelWrites("story")).toBe(true);
      expect(levelWrites("session")).toBe(true);
      expect(levelWrites("full")).toBe(true);
    });
  });
});
