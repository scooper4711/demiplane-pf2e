import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@scooper4711/demiplane-api", () => ({
  findCustomEngineByName: vi.fn(
    (engines: { name: string; type: string; value?: unknown; id?: string }[], storeName: string) =>
      engines.find((e) => e.type === "CustomDemiplaneEngine" && e.name === storeName)
  ),
  // token-source.ts (used by the push auth gate) normalizes via the client's
  // exported helper; mirror the real trim + Bearer-strip so the gate behaves.
  normalizeBearerToken: (raw: string) =>
    raw
      .trim()
      .replace(/^bearer(\s+|$)/i, "")
      .trim(),
}));

vi.stubGlobal("ui", {
  notifications: { error: vi.fn() },
});

let autoSyncEnabled = true;
let configuredToken = "test-token";
vi.stubGlobal("game", {
  settings: {
    get: (_moduleId: string, key: string) => {
      // The push auth gate reconciles the client from this setting (see
      // token-source.ts); a non-empty value keeps the client authenticated.
      if (key === "demiplaneToken") return configuredToken;
      return undefined;
    },
  },
});

import { ExportManager } from "../../src/export/export-manager.js";
import { computeEngineSig } from "../../src/core/engine-sig.js";
import { isSyncActive } from "../../src/sync/sync-pause.js";
import { MODULE_ID } from "../../src/core/types.js";

/** The level every mock actor reports: autoSyncEnabled true = full write; false = no writing. */
function activeWriteLevel(): string {
  return autoSyncEnabled ? "full" : "read-only";
}

function createMockActor(characterId = "char-123", lastUpdated?: string) {
  return {
    getFlag: (_moduleId: string, key: string) => {
      if (key === "characterId") return characterId;
      if (key === "lastUpdated") return lastUpdated;
      if (key === "writeLevel") return activeWriteLevel();
      return undefined;
    },
    setFlag: vi.fn().mockResolvedValue(undefined),
  };
}

function createFlagTrackingActor(characterId = "char-123", lastUpdated?: string) {
  const flags: Record<string, unknown> = { characterId, lastUpdated };
  return {
    getFlag: (_moduleId: string, key: string) => (key === "writeLevel" ? activeWriteLevel() : flags[key]),
    setFlag: vi.fn((_moduleId: string, key: string, value: unknown) => {
      flags[key] = value;
      return Promise.resolve();
    }),
  };
}

function createMockClient(overrides = {}) {
  return {
    fetchCharacterData: vi.fn().mockResolvedValue({
      engines: [
        {
          id: "eng-hp",
          name: "character_hit-points_current",
          value: 30,
          type: "CustomDemiplaneEngine",
          saveType: "CharacterSheet",
          storeType: "override",
          demiplaneEngineId: "de-hp",
          args: { id: null },
        },
        {
          id: "eng-hero",
          name: "character_hero-points",
          value: 1,
          type: "CustomDemiplaneEngine",
          saveType: "CharacterSheet",
          storeType: "override",
          demiplaneEngineId: "de-hero",
          args: { id: null },
        },
      ],
      engineCacheIdsBySource: { "pathfinder2e-v2": ["eng-hp", "eng-hero"] },
      name: "Test Character",
      level: 5,
      avatarUrl: "https://example.com/avatar.png",
      viewPermission: 0,
      editPermission: 0,
      updated: "2026-08-27T00:00:00.000Z",
    }),
    updateCharacter: vi.fn().mockResolvedValue({ success: true, message: null, result: null }),
    fetchCharacterUpdated: vi.fn().mockResolvedValue("2026-08-27T00:00:00.000Z"),
    updateLastAccess: vi.fn().mockResolvedValue(true),
    setToken: vi.fn(),
    isAuthenticated: vi.fn().mockReturnValue(true),
    fetchCharacterJournals: vi.fn().mockResolvedValue([]),
    createCharacterJournal: vi.fn().mockResolvedValue({ objectID: "journal-1", title: "Campaign" }),
    updateCharacterJournal: vi.fn().mockResolvedValue({ objectID: "journal-1", title: "Campaign" }),
    ...overrides,
  };
}

describe("ExportManager", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    autoSyncEnabled = true;
  });

  afterEach(() => {
    vi.useRealTimers();
    configuredToken = "test-token";
  });

  describe("queueChange accumulates changes and resets timer", () => {
    it("accumulates multiple field changes for the same character", () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      manager.queueChange(actor as never, "character_hero-points", 2);

      const pending = manager.getPendingChanges("char-123");
      expect(pending).toHaveLength(2);
      expect(pending.find((c) => c.field === "character_hit-points_current")?.value).toBe(25);
      expect(pending.find((c) => c.field === "character_hero-points")?.value).toBe(2);
    });

    it("overwrites previous value for the same field", () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      manager.queueChange(actor as never, "character_hit-points_current", 20);

      const pending = manager.getPendingChanges("char-123");
      expect(pending).toHaveLength(1);
      expect(pending[0].value).toBe(20);
    });

    it("does nothing when actor has no characterId", () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor(undefined as unknown as string);

      manager.queueChange(actor as never, "character_hit-points_current", 25);

      expect(manager.hasPendingChanges("undefined")).toBe(false);
    });

    it("resets the debounce timer on each new change", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      vi.advanceTimersByTime(1500);

      manager.queueChange(actor as never, "character_hit-points_current", 20);
      vi.advanceTimersByTime(1500);

      // Only 3000ms total, but timer was reset at 1500ms.
      // At this point only 1500ms since last change — no flush yet.
      expect(client.updateCharacter).not.toHaveBeenCalled();

      vi.advanceTimersByTime(600);
      await vi.runAllTimersAsync();

      // After the debounce fires, flush is called
      expect(client.updateCharacter).toHaveBeenCalled();
    });
  });

  describe("flush clears pending changes on success", () => {
    it("removes pending changes after successful push", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      expect(manager.hasPendingChanges("char-123")).toBe(true);

      await manager.flush(actor as never);

      expect(manager.hasPendingChanges("char-123")).toBe(false);
    });

    it("updates sync timestamp after successful push", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      await manager.flush(actor as never);

      expect(actor.setFlag).toHaveBeenCalledWith("demiplane-pf2e", "lastExportTimestamp", expect.any(Number));
    });

    it("re-baselines lastUpdated and engineSig from the server after a successful push", async () => {
      const client = createMockClient({
        fetchCharacterUpdated: vi.fn().mockResolvedValue("2026-08-27T01:00:00.000Z"),
        fetchCharacterData: vi.fn().mockResolvedValue({
          engines: [
            {
              id: "eng-hp",
              name: "character_hit-points_current",
              value: 30,
              type: "CustomDemiplaneEngine",
              saveType: "CharacterSheet",
              storeType: "override",
              demiplaneEngineId: "de-hp",
              args: { id: null },
            },
            {
              id: "eng-hero",
              name: "character_hero-points",
              value: 1,
              type: "CustomDemiplaneEngine",
              saveType: "CharacterSheet",
              storeType: "override",
              demiplaneEngineId: "de-hero",
              args: { id: null },
            },
          ],
          updated: "2026-08-27T01:00:00.000Z",
        }),
      });
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T01:00:00.000Z");

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(true);
      // lastUpdated is refreshed from the server's actual stored timestamp...
      expect(actor.setFlag).toHaveBeenCalledWith("demiplane-pf2e", "lastUpdated", "2026-08-27T01:00:00.000Z");
      // ...and the engineSig baseline is re-derived from the server's real content,
      // not the locally-built engines (which the server may normalize on write).
      expect(actor.setFlag).toHaveBeenCalledWith("demiplane-pf2e", "engineSig", expect.any(String));
    });

    it("re-baselines after a push so a push-triggered follow-up flush does not falsely conflict", async () => {
      // Conflict check reads fetchCharacterUpdated (advances after the first push);
      // syncConflictBaseline re-reads fetchCharacterData (now reflecting the new
      // server timestamp) so the follow-up flush matches instead of re-importing.
      const fetchUpdated = vi
        .fn()
        .mockResolvedValueOnce("2026-08-27T00:00:00.000Z")
        .mockResolvedValueOnce("2026-08-27T00:01:00.000Z")
        .mockResolvedValueOnce("2026-08-27T00:01:00.000Z");
      const fetchData = vi.fn().mockResolvedValue({
        engines: [
          {
            id: "eng-hp",
            name: "character_hit-points_current",
            value: 30,
            type: "CustomDemiplaneEngine",
            saveType: "CharacterSheet",
            storeType: "override",
            demiplaneEngineId: "de-hp",
            args: { id: null },
          },
          {
            id: "eng-hero",
            name: "character_hero-points",
            value: 1,
            type: "CustomDemiplaneEngine",
            saveType: "CharacterSheet",
            storeType: "override",
            demiplaneEngineId: "de-hero",
            args: { id: null },
          },
        ],
        updated: "2026-08-27T00:01:00.000Z",
      });
      const client = createMockClient({ fetchCharacterUpdated: fetchUpdated, fetchCharacterData: fetchData });
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T00:00:00.000Z");

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      const first = await manager.flush(actor as never);
      expect(first.success).toBe(true);
      expect(actor.setFlag).toHaveBeenCalledWith("demiplane-pf2e", "lastUpdated", "2026-08-27T00:01:00.000Z");

      // A downstream actor update (e.g. resource) queues another push.
      manager.queueChange(actor as never, "character_hero-points", 1);
      const second = await manager.flush(actor as never);
      expect(second.success).toBe(true);
    });

    it("passes the overview display blob through the push untouched", async () => {
      // The builder-maintained formated_data renders the overview subtitle.
      // Nothing pushed feeds it, so it must ride along unchanged — omitting it
      // nulls the subtitle on Demiplane.
      const formatedData = { format: { name: "Kyra", class: "Cleric", level: 5, avatar: "x" }, version: 2 };
      const client = createMockClient({
        fetchCharacterData: vi.fn().mockResolvedValue({
          engines: [],
          engineCacheIdsBySource: {},
          name: "Kyra",
          level: 5,
          formatedData,
        }),
      });
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T00:00:00.000Z");

      manager.queueChange(actor as never, "character_hit-points_temp", 9);
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(true);
      expect(client.updateCharacter.mock.calls[0][0].formatedData).toBe(formatedData);
    });

    it("creates a missing override engine when pushing a field that has no existing engine", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T00:00:00.000Z");

      // character_hit-points_temp is not present in the mock's fetched engines.
      manager.queueChange(actor as never, "character_hit-points_temp", 9);
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(true);
      const updateCall = client.updateCharacter.mock.calls[0];
      const engines = updateCall[0].data.engines as Array<Record<string, unknown>>;
      const created = engines.find((e) => e.name === "character_hit-points_temp" && e.type === "CustomDemiplaneEngine");
      expect(created).toBeDefined();
      expect(created?.value).toBe(9);
      expect(created?.storeType).toBe("override");
      expect(created?.saveType).toBe("CharacterSheet");
    });

    it("updates an existing override engine rather than duplicating it", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T00:00:00.000Z");

      // character_hit-points_current DOES exist in the mock's fetched engines.
      manager.queueChange(actor as never, "character_hit-points_current", 12);
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(true);
      const updateCall = client.updateCharacter.mock.calls[0];
      const engines = updateCall[0].data.engines as Array<Record<string, unknown>>;
      const matches = engines.filter((e) => e.name === "character_hit-points_current");
      expect(matches).toHaveLength(1);
      expect(matches[0].value).toBe(12);
    });

    it("pushes an invested toggle as the item's value--is-invested engine", async () => {
      // Server data includes the pendant item engine but no invest flag yet, so
      // the push must create value--is-invested--<demiplaneId> = 1.
      const client = createMockClient({
        fetchCharacterData: vi.fn().mockResolvedValue({
          engines: [
            {
              id: "pendant",
              name: "tabula/item/pendant-of-the-occult-greater-rm.eng",
              type: "DemiplaneEngine",
              saveType: "CharacterSheet",
              demiplaneEngineId: "de-pendant",
              args: { slug: "pendant-of-the-occult-greater-rm" },
            },
          ],
          updated: "2026-08-27T00:00:00.000Z",
        }),
      });
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T00:00:00.000Z");

      manager.queueItemChange(
        actor as never,
        "pendant-of-the-occult-greater-rm",
        "pendant-of-the-occult-greater-rm",
        "equipped",
        { carryType: "worn", handsHeld: 0, invested: true },
        "equipment"
      );
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(true);
      const engines = client.updateCharacter.mock.calls[0][0].data.engines as Array<Record<string, unknown>>;
      const invested = engines.find((e) => e.name === "value--is-invested--de-pendant");
      expect(invested).toBeDefined();
      expect(invested?.value).toBe(1);
      expect(invested?.type).toBe("CustomDemiplaneEngine");
    });

    it("clears the invest flag when an item is uninvested", async () => {
      const client = createMockClient({
        fetchCharacterData: vi.fn().mockResolvedValue({
          engines: [
            {
              id: "pendant",
              name: "tabula/item/pendant-of-the-occult-greater-rm.eng",
              type: "DemiplaneEngine",
              saveType: "CharacterSheet",
              demiplaneEngineId: "de-pendant",
              args: { slug: "pendant-of-the-occult-greater-rm" },
            },
            {
              id: "inv",
              name: "value--is-invested--de-pendant",
              value: 1,
              type: "CustomDemiplaneEngine",
              saveType: "CharacterSheet",
              storeType: "override",
              demiplaneEngineId: "de-inv",
              args: { id: null },
            },
          ],
          updated: "2026-08-27T00:00:00.000Z",
        }),
      });
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T00:00:00.000Z");

      manager.queueItemChange(
        actor as never,
        "pendant-of-the-occult-greater-rm",
        "pendant-of-the-occult-greater-rm",
        "equipped",
        { carryType: "worn", handsHeld: 0, invested: false },
        "equipment"
      );
      await manager.flush(actor as never);

      const engines = client.updateCharacter.mock.calls[0][0].data.engines as Array<Record<string, unknown>>;
      const invested = engines.filter((e) => e.name === "value--is-invested--de-pendant");
      expect(invested).toHaveLength(1);
      expect(invested[0].value).toBe(0);
    });
  });

  describe("cast/expended spell slots", () => {
    it("creates a <engineId>-is-cast engine when a prepared slot is cast", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T00:00:00.000Z");

      // A cast change keys on the prepared spell's Demiplane engine id, not a slug.
      manager.queueItemChange(
        actor as never,
        "fireball-engine-id",
        "fireball-engine-id",
        "cast",
        { expended: true },
        "spell"
      );
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(true);
      const engines = client.updateCharacter.mock.calls[0][0].data.engines as Array<Record<string, unknown>>;
      const cast = engines.find((e) => e.name === "fireball-engine-id-is-cast");
      expect(cast).toBeDefined();
      expect(cast?.value).toBe(1);
      expect(cast?.type).toBe("CustomDemiplaneEngine");
      expect((cast?.args as { parentEngine?: string }).parentEngine).toBe("fireball-engine-id");
    });

    it("removes the <engineId>-is-cast engine when a prepared slot is restored", async () => {
      const client = createMockClient({
        fetchCharacterData: vi.fn().mockResolvedValue({
          engines: [
            {
              id: "cast",
              name: "fireball-engine-id-is-cast",
              value: 1,
              type: "CustomDemiplaneEngine",
              saveType: "CharacterSheet",
              storeType: "override",
              demiplaneEngineId: "de-cast",
              args: { id: null, parentEngine: "fireball-engine-id" },
            },
          ],
          updated: "2026-08-27T00:00:00.000Z",
        }),
      });
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T00:00:00.000Z");

      manager.queueItemChange(
        actor as never,
        "fireball-engine-id",
        "fireball-engine-id",
        "cast",
        { expended: false },
        "spell"
      );
      await manager.flush(actor as never);

      const engines = client.updateCharacter.mock.calls[0][0].data.engines as Array<Record<string, unknown>>;
      expect(engines.find((e) => e.name === "fireball-engine-id-is-cast")).toBeUndefined();
    });
  });

  describe("container moves", () => {
    /** A character holding a dagger and a backpack (the container), plus helpers. */
    function containerClient(extraEngines: Array<Record<string, unknown>> = []) {
      return createMockClient({
        fetchCharacterData: vi.fn().mockResolvedValue({
          engines: [
            {
              id: "dagger",
              name: "tabula/item/dagger-rm.eng",
              type: "DemiplaneEngine",
              saveType: "CharacterSheet",
              demiplaneEngineId: "de-dagger",
              args: { slug: "dagger-rm" },
            },
            {
              id: "backpack",
              name: "tabula/item/backpack-rm.eng",
              type: "DemiplaneEngine",
              saveType: "CharacterSheet",
              demiplaneEngineId: "de-backpack",
              args: { slug: "backpack-rm" },
            },
            ...extraEngines,
          ],
          updated: "2026-08-27T00:00:00.000Z",
        }),
      });
    }

    function pushedEngines(client: ReturnType<typeof createMockClient>): Array<Record<string, unknown>> {
      return client.updateCharacter.mock.calls[0][0].data.engines as Array<Record<string, unknown>>;
    }

    it("creates a <item>-container engine pointing at the target container", async () => {
      const client = containerClient();
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T00:00:00.000Z");

      manager.queueItemChange(
        actor as never,
        "dagger-rm",
        "dagger-rm",
        "container",
        { containerEngineId: "de-backpack" },
        "weapon"
      );
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(true);
      const link = pushedEngines(client).find((e) => e.name === "de-dagger-container");
      expect(link).toBeDefined();
      // Value is the target container's engine id, matching the import representation.
      expect(link?.value).toBe("de-backpack");
      expect(link?.type).toBe("CustomDemiplaneEngine");
      expect((link?.args as { parentEngine?: string }).parentEngine).toBe("de-dagger");
    });

    it("writes distinct links for two containers that share a slug", async () => {
      // Two backpacks (same slug) with distinct engine ids: the change carries
      // the target's engine id, so the item lands in the RIGHT one — the case
      // the old slug-based resolution couldn't express.
      const client = containerClient([
        {
          id: "backpack2",
          name: "tabula/item/backpack-rm.eng",
          type: "DemiplaneEngine",
          saveType: "CharacterSheet",
          demiplaneEngineId: "de-backpack-2",
          args: { slug: "backpack-rm" },
        },
      ]);
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T00:00:00.000Z");

      manager.queueItemChange(
        actor as never,
        "dagger-rm",
        "dagger-rm",
        "container",
        { containerEngineId: "de-backpack-2" },
        "weapon"
      );
      await manager.flush(actor as never);

      const link = pushedEngines(client).find((e) => e.name === "de-dagger-container");
      expect(link?.value).toBe("de-backpack-2");
    });

    it("updates an existing container link when moved to another container", async () => {
      const client = containerClient([
        {
          id: "sack",
          name: "tabula/item/sack-rm.eng",
          type: "DemiplaneEngine",
          saveType: "CharacterSheet",
          demiplaneEngineId: "de-sack",
          args: { slug: "sack-rm" },
        },
        {
          id: "link",
          name: "de-dagger-container",
          value: "de-sack",
          type: "CustomDemiplaneEngine",
          saveType: "CharacterSheet",
          storeType: "override",
          demiplaneEngineId: "de-link",
          args: { id: null, parentEngine: "de-dagger" },
        },
      ]);
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T00:00:00.000Z");

      manager.queueItemChange(
        actor as never,
        "dagger-rm",
        "dagger-rm",
        "container",
        { containerEngineId: "de-backpack" },
        "weapon"
      );
      await manager.flush(actor as never);

      const links = pushedEngines(client).filter((e) => e.name === "de-dagger-container");
      expect(links).toHaveLength(1);
      expect(links[0].value).toBe("de-backpack");
    });

    it("removes the container link when the item is moved to the top level", async () => {
      const client = containerClient([
        {
          id: "link",
          name: "de-dagger-container",
          value: "de-backpack",
          type: "CustomDemiplaneEngine",
          saveType: "CharacterSheet",
          storeType: "override",
          demiplaneEngineId: "de-link",
          args: { id: null, parentEngine: "de-dagger" },
        },
      ]);
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T00:00:00.000Z");

      manager.queueItemChange(
        actor as never,
        "dagger-rm",
        "dagger-rm",
        "container",
        { containerEngineId: null },
        "weapon"
      );
      await manager.flush(actor as never);

      expect(pushedEngines(client).some((e) => e.name === "de-dagger-container")).toBe(false);
    });

    it("leaves a top-level item with no link when it has no container engine", async () => {
      // A re-sync queues a null container for every top-level item; when the
      // item has no existing -container engine, that's a harmless no-op.
      const client = containerClient();
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T00:00:00.000Z");

      manager.queueItemChange(
        actor as never,
        "dagger-rm",
        "dagger-rm",
        "container",
        { containerEngineId: null },
        "weapon"
      );
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(true);
      expect(pushedEngines(client).some((e) => e.name === "de-dagger-container")).toBe(false);
    });

    it("strips the container link when the item is deleted", async () => {
      const client = containerClient([
        {
          id: "link",
          name: "de-dagger-container",
          value: "de-backpack",
          type: "CustomDemiplaneEngine",
          saveType: "CharacterSheet",
          storeType: "override",
          demiplaneEngineId: "de-link",
          args: { id: null, parentEngine: "de-dagger" },
        },
      ]);
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T00:00:00.000Z");

      manager.queueItemDelete(actor as never, "dagger-rm");
      await manager.flush(actor as never);

      const engines = pushedEngines(client);
      expect(engines.some((e) => e.name === "tabula/item/dagger-rm.eng")).toBe(false);
      expect(engines.some((e) => e.name === "de-dagger-container")).toBe(false);
    });
  });

  describe("flush detects conflicts via updated timestamp", () => {
    it("returns conflict when server updated differs from stored lastUpdated", async () => {
      const client = createMockClient({
        fetchCharacterUpdated: vi.fn().mockResolvedValue("2026-08-27T12:00:00.000Z"),
      });
      const manager = new ExportManager(client as never);
      const actor = createMockActor("char-123", "2026-08-27T10:00:00.000Z");

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(false);
      expect(result.conflict).toBe(true);
      expect(result.error).toContain("Conflict");
      expect(client.fetchCharacterUpdated).toHaveBeenCalledWith("char-123");
      expect(client.updateCharacter).not.toHaveBeenCalled();
      expect(actor.setFlag).not.toHaveBeenCalledWith("demiplane-pf2e", "lastExportTimestamp", expect.any(Number));
    });

    it("invokes the registered conflict handler on conflict", async () => {
      const client = createMockClient({
        fetchCharacterUpdated: vi.fn().mockResolvedValue("2026-08-27T12:00:00.000Z"),
      });
      const manager = new ExportManager(client as never);
      const onConflict = vi.fn().mockResolvedValue(undefined);
      manager.setOnConflictHandler(onConflict);
      const actor = createMockActor("char-123", "2026-08-27T10:00:00.000Z");

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      const result = await manager.flush(actor as never);

      expect(result.conflict).toBe(true);
      await vi.waitFor(() => expect(onConflict).toHaveBeenCalledWith(actor));
    });

    it("does not invoke the conflict handler when there is no conflict", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const onConflict = vi.fn().mockResolvedValue(undefined);
      manager.setOnConflictHandler(onConflict);
      const actor = createMockActor("char-123", "2026-08-27T00:00:00.000Z");

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(true);
      expect(onConflict).not.toHaveBeenCalled();
    });

    it("proceeds with push when server updated matches stored lastUpdated", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor("char-123", "2026-08-27T00:00:00.000Z");

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(true);
      expect(result.conflict).toBeUndefined();
      expect(client.updateCharacter).toHaveBeenCalled();
    });

    it("proceeds with push when no lastUpdated flag is stored", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor("char-123");

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(true);
      expect(client.updateCharacter).toHaveBeenCalled();
    });

    it("does not report a conflict when updated advanced but engine content is unchanged", async () => {
      // Mirrors the real-world case: a pushed edit plus a benign Demiplane-sheet
      // `updated` bump that doesn't actually change any engine content.
      const storedEngines = [
        {
          id: "eng-hp",
          name: "character_hit-points_current",
          value: 30,
          type: "CustomDemiplaneEngine",
          saveType: "CharacterSheet",
          storeType: "override",
          demiplaneEngineId: "de-hp",
          args: { id: null },
        },
        {
          id: "eng-hero",
          name: "character_hero-points",
          value: 1,
          type: "CustomDemiplaneEngine",
          saveType: "CharacterSheet",
          storeType: "override",
          demiplaneEngineId: "de-hero",
          args: { id: null },
        },
      ];
      const client = createMockClient({
        fetchCharacterUpdated: vi.fn().mockResolvedValue("2026-08-27T12:00:00.000Z"),
        fetchCharacterData: vi.fn().mockResolvedValue({ engines: storedEngines }),
      });
      const manager = new ExportManager(client as never);
      const onConflict = vi.fn().mockResolvedValue(undefined);
      manager.setOnConflictHandler(onConflict);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T10:00:00.000Z");
      actor.setFlag("demiplane-pf2e", "engineSig", computeEngineSig(storedEngines));

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(true);
      expect(result.conflict).toBeUndefined();
      expect(onConflict).not.toHaveBeenCalled();
      expect(client.updateCharacter).toHaveBeenCalled();
    });

    it("still reports a conflict when updated advanced AND engine content actually changed", async () => {
      const storedEngines = [
        {
          id: "eng-hp",
          name: "character_hit-points_current",
          value: 30,
          type: "CustomDemiplaneEngine",
          saveType: "CharacterSheet",
          storeType: "override",
          demiplaneEngineId: "de-hp",
          args: { id: null },
        },
        {
          id: "eng-hero",
          name: "character_hero-points",
          value: 1,
          type: "CustomDemiplaneEngine",
          saveType: "CharacterSheet",
          storeType: "override",
          demiplaneEngineId: "de-hero",
          args: { id: null },
        },
      ];
      const changedEngines = [
        {
          id: "eng-hp",
          name: "character_hit-points_current",
          value: 99,
          type: "CustomDemiplaneEngine",
          saveType: "CharacterSheet",
          storeType: "override",
          demiplaneEngineId: "de-hp",
          args: { id: null },
        },
        {
          id: "eng-hero",
          name: "character_hero-points",
          value: 1,
          type: "CustomDemiplaneEngine",
          saveType: "CharacterSheet",
          storeType: "override",
          demiplaneEngineId: "de-hero",
          args: { id: null },
        },
      ];
      const client = createMockClient({
        fetchCharacterUpdated: vi.fn().mockResolvedValue("2026-08-27T12:00:00.000Z"),
        fetchCharacterData: vi.fn().mockResolvedValue({ engines: changedEngines }),
      });
      const manager = new ExportManager(client as never);
      const onConflict = vi.fn().mockResolvedValue(undefined);
      manager.setOnConflictHandler(onConflict);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T10:00:00.000Z");
      actor.setFlag("demiplane-pf2e", "engineSig", computeEngineSig(storedEngines));

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(false);
      expect(result.conflict).toBe(true);
      expect(onConflict).toHaveBeenCalled();
      expect(client.updateCharacter).not.toHaveBeenCalled();
    });
  });

  describe("flush serializes overlapping flushes per character", () => {
    /**
     * Builds a client whose server `updated` advances when `updateCharacter`
     * lands, and whose `fetchCharacterData` reflects the current server timestamp.
     * `updateCharacter` parks on a gate the test releases, so a first flush can be
     * held mid-push while a second flush is launched — reproducing the overlap
     * that used to produce a false conflict.
     */
    function createRaceClient() {
      const engines = [
        {
          id: "eng-hp",
          name: "character_hit-points_current",
          value: 30,
          type: "CustomDemiplaneEngine",
          saveType: "CharacterSheet",
          storeType: "override",
          demiplaneEngineId: "de-hp",
          args: { id: null },
        },
      ];
      const state = { updated: "2026-08-27T10:00:00.000Z" };
      let releaseFirstWrite: () => void;
      const firstWriteGate = new Promise<void>((resolve) => {
        releaseFirstWrite = resolve;
      });
      let firstWriteSeen = false;
      let signalFirstParked: () => void;
      // Resolves once flush #1's write has advanced the server timestamp and is
      // parked — the exact moment a second flush would see advanced-server /
      // stale-local without the lock.
      const firstParked = new Promise<void>((resolve) => {
        signalFirstParked = resolve;
      });

      // After the first write lands, the server's engine content differs from the
      // pre-flush baseline (flush #1 changed an item engine) — so a second flush
      // comparing the fresh content against the STALE engineSig would see a real
      // content difference and declare a conflict. This is the item/equipped churn
      // that turned the timestamp race into a false conflict in the live session.
      const changedEngines = [
        ...engines,
        {
          id: "eng-item",
          name: "de-item-is-equipped",
          value: 1,
          type: "CustomDemiplaneEngine",
          saveType: "CharacterSheet",
          storeType: "override",
          demiplaneEngineId: "de-item",
          args: { id: null },
        },
      ];

      const client = createMockClient({
        fetchCharacterUpdated: vi.fn(() => Promise.resolve(state.updated)),
        fetchCharacterData: vi.fn(() =>
          Promise.resolve({ engines: firstWriteSeen ? changedEngines : engines, updated: state.updated })
        ),
        updateCharacter: vi.fn(async () => {
          // The write lands on the server first (advancing `updated`), then the
          // FIRST write parks so a second flush can try to run against it.
          state.updated = `2026-08-27T1${firstWriteSeen ? "2" : "1"}:00:00.000Z`;
          if (!firstWriteSeen) {
            firstWriteSeen = true;
            signalFirstParked();
            await firstWriteGate;
          }
          return { success: true, message: null, result: null };
        }),
      });

      return { client, engines, firstParked: () => firstParked, release: () => releaseFirstWrite() };
    }

    it("holds the second flush until the first re-baselines, so no false conflict occurs", async () => {
      const { client, engines, firstParked, release } = createRaceClient();
      const manager = new ExportManager(client as never);
      const onConflict = vi.fn().mockResolvedValue(undefined);
      manager.setOnConflictHandler(onConflict);
      const actor = createFlagTrackingActor("char-123", "2026-08-27T10:00:00.000Z");
      actor.setFlag("demiplane-pf2e", "engineSig", computeEngineSig(engines));

      // Flush #1 begins; wait until it has advanced the server timestamp and
      // parked mid-write. Now the server is ahead of the stored flag.
      manager.queueChange(actor as never, "character_hit-points_current", 25);
      const first = manager.flush(actor as never);
      await firstParked();

      // Flush #2 is launched while flush #1 is still mid-push (server already
      // advanced, flush #1 not yet re-baselined). Without the mutex its conflict
      // check reads advanced-server vs. stale-flag and declares a false conflict;
      // with the mutex it waits for flush #1 to finish and re-baseline first.
      manager.queueChange(actor as never, "character_hero-points", 1);
      const second = manager.flush(actor as never);
      // Give an unlocked flush #2 ample microtasks to reach its conflict check
      // and (incorrectly) fire the conflict handler before we release flush #1.
      for (let i = 0; i < 10; i++) await Promise.resolve();

      release();
      const [firstResult, secondResult] = await Promise.all([first, second]);

      // The guarantee under test: the second flush never mistakes the first
      // flush's own committed write for a third-party edit. Both succeed and the
      // conflict handler (which would re-import) is never invoked. (The second
      // flush may find no work to push once the first clears the shared buffer;
      // what matters is that it does not conflict.)
      expect(firstResult.success).toBe(true);
      expect(secondResult.success).toBe(true);
      expect(secondResult.conflict).toBeUndefined();
      expect(onConflict).not.toHaveBeenCalled();
    });
  });

  describe("flush retains pending changes on failure", () => {
    it("keeps pending changes when all retries fail", async () => {
      const client = createMockClient({
        updateCharacter: vi.fn().mockResolvedValue({ success: false, message: "test error", result: null }),
      });
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueChange(actor as never, "character_hit-points_current", 25);

      // Advance past debounce to trigger the flush naturally
      await vi.advanceTimersByTimeAsync(2000);

      // Advance through all backoff delays: 1s, 2s, 4s
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(2000);
      await vi.advanceTimersByTimeAsync(4000);

      expect(manager.hasPendingChanges("char-123")).toBe(true);
    });

    it("displays ui.notifications.error on failure", async () => {
      const client = createMockClient({
        updateCharacter: vi.fn().mockResolvedValue({ success: false, message: "test error", result: null }),
      });
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueChange(actor as never, "character_hit-points_current", 25);

      // Advance past debounce to trigger the flush naturally
      await vi.advanceTimersByTimeAsync(2000);

      // Advance through all backoff delays
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(2000);
      await vi.advanceTimersByTimeAsync(4000);

      expect(ui.notifications.error).toHaveBeenCalledWith(expect.stringContaining("Demiplane sync failed"));
    });
  });

  describe("flush returns rate limit error when exceeded", () => {
    it("rejects flush when 30 calls have been made in 60 seconds", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      // Simulate 30 successful flushes to fill the rate limit window
      for (let i = 0; i < 30; i++) {
        manager.queueChange(actor as never, "character_hit-points_current", i);
        await manager.flush(actor as never);
      }

      // The 31st should be rate limited
      manager.queueChange(actor as never, "character_hit-points_current", 99);
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(false);
      expect(result.error).toContain("Rate limit exceeded");
    });
  });

  describe("exponential backoff retries", () => {
    it("retries up to 3 times with increasing delays", async () => {
      let callCount = 0;
      const updateMock = vi.fn().mockImplementation(() => {
        callCount++;
        return Promise.resolve({ success: callCount >= 4, message: null, result: null });
      });

      const client = createMockClient({
        updateCharacter: updateMock,
      });
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      // Queue a change then advance past debounce to trigger flush naturally
      manager.queueChange(actor as never, "character_hit-points_current", 25);

      // Advance past the debounce window to trigger the single flush
      await vi.advanceTimersByTimeAsync(2000);

      // Now advance through backoff delays: 1s, 2s, 4s
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(2000);
      await vi.advanceTimersByTimeAsync(4000);

      // 4 attempts total: initial + 3 retries
      expect(updateMock).toHaveBeenCalledTimes(4);
    });

    it("fails after all retry attempts are exhausted", async () => {
      const client = createMockClient({
        updateCharacter: vi.fn().mockResolvedValue({ success: false, message: "test error", result: null }),
      });
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueChange(actor as never, "character_hit-points_current", 25);

      // Advance past debounce to trigger flush
      await vi.advanceTimersByTimeAsync(2000);

      // Advance through all backoff delays
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(2000);
      await vi.advanceTimersByTimeAsync(4000);

      // Pending changes should still be there since all attempts failed
      expect(manager.hasPendingChanges("char-123")).toBe(true);
      expect(ui.notifications.error).toHaveBeenCalledWith(expect.stringContaining("Demiplane sync failed"));
    });

    it("succeeds immediately without backoff when first attempt works", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(true);
      expect(client.updateCharacter).toHaveBeenCalledTimes(1);
    });

    it("sends all engines with updated values for changed fields", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      await manager.flush(actor as never);

      expect(client.fetchCharacterData).toHaveBeenCalledWith("char-123");
      expect(client.updateCharacter).toHaveBeenCalledWith({
        id: "char-123",
        data: {
          engineCacheIdsBySource: { "pathfinder2e-v2": ["eng-hp", "eng-hero"] },
          engines: [
            {
              id: "eng-hp",
              name: "character_hit-points_current",
              value: 25,
              type: "CustomDemiplaneEngine",
              saveType: "CharacterSheet",
              storeType: "override",
              demiplaneEngineId: "de-hp",
              args: { id: null },
            },
            {
              id: "eng-hero",
              name: "character_hero-points",
              value: 1,
              type: "CustomDemiplaneEngine",
              saveType: "CharacterSheet",
              storeType: "override",
              demiplaneEngineId: "de-hero",
              args: { id: null },
            },
          ],
        },
        name: "Test Character",
        level: 5,
        avatarUrl: "https://example.com/avatar.png",
        viewPermission: 0,
        editPermission: 0,
      });
    });

    it("batches multiple changed fields into a single payload", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      manager.queueChange(actor as never, "character_hero-points", 2);
      await manager.flush(actor as never);

      expect(client.updateCharacter).toHaveBeenCalledTimes(1);
      const payload = vi.mocked(client.updateCharacter).mock.calls[0][0];
      expect(payload.data.engines).toHaveLength(2);
      expect(payload.data.engines.map((e: { name: string }) => e.name)).toEqual(
        expect.arrayContaining(["character_hit-points_current", "character_hero-points"])
      );
      expect(payload.data.engines.map((e: { id: string }) => e.id)).toEqual(
        expect.arrayContaining(["eng-hp", "eng-hero"])
      );
    });
  });

  describe("flush with no pending changes", () => {
    it("returns success with no API call when no changes are pending", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      const result = await manager.flush(actor as never);

      expect(result.success).toBe(true);
      expect(client.updateCharacter).not.toHaveBeenCalled();
    });
  });

  describe("flush with no characterId", () => {
    it("writes nothing and reports success for a Read-only actor without a link", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = { getFlag: () => undefined, setFlag: vi.fn() };

      const result = await manager.flush(actor as never);

      expect(result).toEqual({ success: true });
    });

    it("returns error when actor has no linked character", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      // A level that writes but no link: only the missing link stops the push.
      const actor = {
        getFlag: (_moduleId: string, key: string) => (key === "writeLevel" ? "full" : undefined),
        setFlag: vi.fn(),
      };

      const result = await manager.flush(actor as never);

      expect(result.success).toBe(false);
      expect(result.error).toContain("no linked character ID");
    });
  });

  describe("flush without authentication", () => {
    it("returns an error and notifies the user when no token is configured", async () => {
      // Auth is now gated on the live setting (reconciled into the client), not
      // a cached isAuthenticated flag — so an empty setting is what makes the
      // push unauthenticated.
      configuredToken = "";
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(false);
      expect(result.error).toContain("No Demiplane token");
      expect(client.updateCharacter).not.toHaveBeenCalled();
      expect(ui.notifications.error).toHaveBeenCalledWith(expect.stringContaining("Demiplane sync failed"));
    });
  });

  describe("discardPending", () => {
    it("drops queued changes so the debounce pushes nothing", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      manager.discardPending("char-123");
      await vi.advanceTimersByTimeAsync(60_000);

      expect(manager.hasPendingChanges("char-123")).toBe(false);
      expect(client.updateCharacter).not.toHaveBeenCalled();
    });
  });

  describe("suspend during import", () => {
    it("ignores queued changes and drops pending state while suspended", () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      expect(manager.hasPendingChanges("char-123")).toBe(true);

      manager.suspend("char-123");
      expect(manager.hasPendingChanges("char-123")).toBe(false);

      manager.queueChange(actor as never, "character_hero-points", 2);
      expect(manager.hasPendingChanges("char-123")).toBe(false);

      manager.resume("char-123");
      manager.queueChange(actor as never, "character_hero-points", 3);
      expect(manager.hasPendingChanges("char-123")).toBe(true);
    });

    it("scopes suspension per character so resuming one does not un-suspend another", () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);

      const actorA = makeActorForCharacter("char-a");
      const actorB = makeActorForCharacter("char-b");

      manager.suspend("char-a");
      manager.suspend("char-b");

      manager.queueChange(actorA as never, "character_hit-points_current", 1);
      manager.queueChange(actorB as never, "character_hit-points_current", 1);
      expect(manager.hasPendingChanges("char-a")).toBe(false);
      expect(manager.hasPendingChanges("char-b")).toBe(false);

      // Resuming char-a must NOT prematurely re-enable char-b's exports.
      manager.resume("char-a");
      manager.queueChange(actorB as never, "character_hero-points", 2);
      expect(manager.hasPendingChanges("char-b")).toBe(false);

      manager.resume("char-b");
      manager.queueChange(actorB as never, "character_hero-points", 3);
      expect(manager.hasPendingChanges("char-b")).toBe(true);
    });

    it("ref-counts repeated suspends of the same character", () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = makeActorForCharacter("char-x");

      manager.suspend("char-x");
      manager.suspend("char-x");
      manager.resume("char-x"); // one suspend still outstanding -> still suspended
      manager.queueChange(actor as never, "character_hit-points_current", 1);
      expect(manager.hasPendingChanges("char-x")).toBe(false);

      manager.resume("char-x"); // fully resumed
      manager.queueChange(actor as never, "character_hit-points_current", 2);
      expect(manager.hasPendingChanges("char-x")).toBe(true);
    });
  });

  function makeActorForCharacter(id: string): Actor {
    return createMockActor(id) as unknown as Actor;
  }

  describe("item hand slot assignment", () => {
    function makeClientWithItems(itemEngines: Record<string, unknown>[]) {
      const base = createMockClient();
      base.fetchCharacterData.mockResolvedValue({
        engines: [
          {
            id: "eng-hp",
            name: "character_hit-points_current",
            value: 30,
            type: "CustomDemiplaneEngine",
            saveType: "CharacterSheet",
            storeType: "override",
            demiplaneEngineId: "de-hp",
            args: { id: null },
          },
          {
            id: "hand-primary",
            name: "character_hand_primary_equipped-id",
            value: "na",
            type: "CustomDemiplaneEngine",
            saveType: "CharacterSheet",
            storeType: "override",
            demiplaneEngineId: "de-primary",
            args: { id: null },
          },
          {
            id: "hand-offhand",
            name: "character_hand_offhand_equipped-id",
            value: "na",
            type: "CustomDemiplaneEngine",
            saveType: "CharacterSheet",
            storeType: "override",
            demiplaneEngineId: "de-offhand",
            args: { id: null },
          },
          {
            id: "hand-both",
            name: "character_hand_both_equipped-id",
            value: "na",
            type: "CustomDemiplaneEngine",
            saveType: "CharacterSheet",
            storeType: "override",
            demiplaneEngineId: "de-both",
            args: { id: null },
          },
          ...itemEngines,
        ],
        engineCacheIdsBySource: { "pathfinder2e-v2": ["eng-hp"] },
        name: "Test Character",
        level: 5,
        avatarUrl: "https://example.com/avatar.png",
        viewPermission: 0,
        editPermission: 0,
      });
      return base;
    }

    function itemEngine(slug: string, demiplaneId: string) {
      return {
        id: `eng-${slug}`,
        demiplaneEngineId: demiplaneId,
        name: `tabula/item/${slug}.eng`,
        type: "DemiplaneEngine",
        saveType: "CharacterSheet",
        args: { id: null, slug },
      };
    }

    function findEngine(payload: { data: { engines: { name: string; value: unknown }[] } }, name: string) {
      return payload.data.engines.find((e) => e.name === name)?.value;
    }

    it("assigns first 1H to primary, second 1H to offhand", async () => {
      const client = makeClientWithItems([itemEngine("sword-a", "id-a"), itemEngine("sword-b", "id-b")]);
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueItemChange(
        actor as never,
        "sword-a",
        undefined,
        "equipped",
        { carryType: "held", handsHeld: 1 },
        "weapon"
      );
      manager.queueItemChange(
        actor as never,
        "sword-b",
        undefined,
        "equipped",
        { carryType: "held", handsHeld: 1 },
        "weapon"
      );
      await manager.flush(actor as never);

      const payload = vi.mocked(client.updateCharacter).mock.calls[0][0];
      expect(findEngine(payload, "character_hand_primary_equipped-id")).toBe("id-a");
      expect(findEngine(payload, "character_hand_offhand_equipped-id")).toBe("id-b");
      expect(findEngine(payload, "character_hand_both_equipped-id")).toBe("na");
    });

    it("ignores third and subsequent 1H items", async () => {
      const client = makeClientWithItems([
        itemEngine("sword-a", "id-a"),
        itemEngine("sword-b", "id-b"),
        itemEngine("sword-c", "id-c"),
      ]);
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueItemChange(
        actor as never,
        "sword-a",
        undefined,
        "equipped",
        { carryType: "held", handsHeld: 1 },
        "weapon"
      );
      manager.queueItemChange(
        actor as never,
        "sword-b",
        undefined,
        "equipped",
        { carryType: "held", handsHeld: 1 },
        "weapon"
      );
      manager.queueItemChange(
        actor as never,
        "sword-c",
        undefined,
        "equipped",
        { carryType: "held", handsHeld: 1 },
        "weapon"
      );
      await manager.flush(actor as never);

      const payload = vi.mocked(client.updateCharacter).mock.calls[0][0];
      expect(findEngine(payload, "character_hand_primary_equipped-id")).toBe("id-a");
      expect(findEngine(payload, "character_hand_offhand_equipped-id")).toBe("id-b");
    });

    it("places a 2H weapon in both hands and ignores subsequent held items", async () => {
      const client = makeClientWithItems([itemEngine("greatsword", "id-gs"), itemEngine("sword-a", "id-a")]);
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueItemChange(
        actor as never,
        "greatsword",
        undefined,
        "equipped",
        { carryType: "held", handsHeld: 2 },
        "weapon"
      );
      manager.queueItemChange(
        actor as never,
        "sword-a",
        undefined,
        "equipped",
        { carryType: "held", handsHeld: 1 },
        "weapon"
      );
      await manager.flush(actor as never);

      const payload = vi.mocked(client.updateCharacter).mock.calls[0][0];
      expect(findEngine(payload, "character_hand_both_equipped-id")).toBe("id-gs");
      expect(findEngine(payload, "character_hand_primary_equipped-id")).toBe("na");
      expect(findEngine(payload, "character_hand_offhand_equipped-id")).toBe("na");
    });

    it("ignores a 2H that follows a 1H, then assigns next 1H to offhand", async () => {
      const client = makeClientWithItems([
        itemEngine("sword-a", "id-a"),
        itemEngine("greatsword", "id-gs"),
        itemEngine("sword-b", "id-b"),
      ]);
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueItemChange(
        actor as never,
        "sword-a",
        undefined,
        "equipped",
        { carryType: "held", handsHeld: 1 },
        "weapon"
      );
      manager.queueItemChange(
        actor as never,
        "greatsword",
        undefined,
        "equipped",
        { carryType: "held", handsHeld: 2 },
        "weapon"
      );
      manager.queueItemChange(
        actor as never,
        "sword-b",
        undefined,
        "equipped",
        { carryType: "held", handsHeld: 1 },
        "weapon"
      );
      await manager.flush(actor as never);

      const payload = vi.mocked(client.updateCharacter).mock.calls[0][0];
      expect(findEngine(payload, "character_hand_primary_equipped-id")).toBe("id-a");
      expect(findEngine(payload, "character_hand_offhand_equipped-id")).toBe("id-b");
      expect(findEngine(payload, "character_hand_both_equipped-id")).toBe("na");
    });

    it("clears hands when a held item is unequipped", async () => {
      const client = makeClientWithItems([itemEngine("sword-a", "id-a")]);
      client.fetchCharacterData.mockResolvedValue({
        engines: [
          {
            id: "hand-primary",
            name: "character_hand_primary_equipped-id",
            value: "id-a",
            type: "CustomDemiplaneEngine",
            saveType: "CharacterSheet",
            storeType: "override",
            demiplaneEngineId: "de-primary",
            args: { id: null },
          },
          itemEngine("sword-a", "id-a"),
        ],
        engineCacheIdsBySource: {},
        name: "Test Character",
        level: 5,
        avatarUrl: "https://example.com/avatar.png",
        viewPermission: 0,
        editPermission: 0,
      });

      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueItemChange(
        actor as never,
        "sword-a",
        undefined,
        "equipped",
        { carryType: "stowed", handsHeld: 0 },
        "weapon"
      );
      await manager.flush(actor as never);

      const payload = vi.mocked(client.updateCharacter).mock.calls[0][0];
      expect(findEngine(payload, "character_hand_primary_equipped-id")).toBe("na");
    });

    it("resolves a remastered (-rm) engine slug from a stripped Foundry slug", async () => {
      const client = makeClientWithItems([itemEngine("bastard-sword-rm", "id-bastard")]);
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueItemChange(
        actor as never,
        "bastard-sword",
        undefined,
        "equipped",
        { carryType: "held", handsHeld: 1 },
        "weapon"
      );
      await manager.flush(actor as never);

      const payload = vi.mocked(client.updateCharacter).mock.calls[0][0];
      expect(findEngine(payload, "character_hand_primary_equipped-id")).toBe("id-bastard");
    });

    it("sets armor -is-equipped to 0 when worn but not in its slot", async () => {
      const client = makeClientWithItems([
        itemEngine("armored-coat", "id-coat"),
        {
          id: "eng-coat-equipped",
          name: "id-coat-is-equipped",
          value: 1,
          type: "CustomDemiplaneEngine",
          saveType: "CharacterSheet",
          storeType: "override",
          demiplaneEngineId: "de-coat-equipped",
          args: { id: null },
        },
      ]);
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueItemChange(
        actor as never,
        "armored-coat",
        undefined,
        "equipped",
        { carryType: "worn", handsHeld: 0, inSlot: false },
        "armor"
      );
      await manager.flush(actor as never);

      const payload = vi.mocked(client.updateCharacter).mock.calls[0][0];
      expect(findEngine(payload, "id-coat-is-equipped")).toBe(0);
    });

    it("sets armor -is-equipped to 1 when worn in its slot", async () => {
      const client = makeClientWithItems([
        itemEngine("armored-coat", "id-coat"),
        {
          id: "eng-coat-equipped",
          name: "id-coat-is-equipped",
          value: 0,
          type: "CustomDemiplaneEngine",
          saveType: "CharacterSheet",
          storeType: "override",
          demiplaneEngineId: "de-coat-equipped",
          args: { id: null },
        },
      ]);
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueItemChange(
        actor as never,
        "armored-coat",
        undefined,
        "equipped",
        { carryType: "worn", handsHeld: 0, inSlot: true },
        "armor"
      );
      await manager.flush(actor as never);

      const payload = vi.mocked(client.updateCharacter).mock.calls[0][0];
      expect(findEngine(payload, "id-coat-is-equipped")).toBe(1);
    });
  });

  describe("item deletion", () => {
    function makeClientWithItems(itemEngines: Record<string, unknown>[]) {
      const base = createMockClient();
      base.fetchCharacterData.mockResolvedValue({
        engines: [
          {
            id: "eng-hp",
            name: "character_hit-points_current",
            value: 30,
            type: "CustomDemiplaneEngine",
            saveType: "CharacterSheet",
            storeType: "override",
            demiplaneEngineId: "de-hp",
            args: { id: null },
          },
          ...itemEngines,
        ],
        engineCacheIdsBySource: { "pathfinder2e-v2": ["eng-hp"] },
        name: "Test Character",
        level: 5,
        avatarUrl: "https://example.com/avatar.png",
        viewPermission: 0,
        editPermission: 0,
      });
      return base;
    }

    function itemEngine(slug: string, demiplaneId: string) {
      return {
        id: `eng-${slug}`,
        demiplaneEngineId: demiplaneId,
        name: `tabula/item/${slug}.eng`,
        type: "DemiplaneEngine",
        saveType: "CharacterSheet",
        args: { id: null, slug },
      };
    }

    function customEngine(name: string, value: number) {
      return {
        id: `eng-${name}`,
        name,
        value,
        type: "CustomDemiplaneEngine",
        saveType: "CharacterSheet",
        storeType: "override",
        demiplaneEngineId: `de-${name}`,
        args: { id: null },
      };
    }

    function hasEngine(payload: { data: { engines: { name: string }[] } }, name: string) {
      return payload.data.engines.some((e) => e.name === name);
    }

    it("removes the deleted item engine and its related custom engines", async () => {
      const client = makeClientWithItems([
        itemEngine("armored-coat", "id-coat"),
        customEngine("id-coat--quantity", 2),
        customEngine("id-coat-is-equipped", 1),
        itemEngine("longsword", "id-sword"),
      ]);
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueItemDelete(actor as never, "armored-coat");
      await manager.flush(actor as never);

      const payload = vi.mocked(client.updateCharacter).mock.calls[0][0];
      expect(hasEngine(payload, "tabula/item/armored-coat.eng")).toBe(false);
      expect(hasEngine(payload, "id-coat--quantity")).toBe(false);
      expect(hasEngine(payload, "id-coat-is-equipped")).toBe(false);
      expect(hasEngine(payload, "tabula/item/longsword.eng")).toBe(true);
    });

    it("matches the deleted item via slug normalization", async () => {
      const client = makeClientWithItems([itemEngine("arrows", "id-arrows")]);
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueItemDelete(actor as never, "arrow");
      await manager.flush(actor as never);

      const payload = vi.mocked(client.updateCharacter).mock.calls[0][0];
      expect(hasEngine(payload, "tabula/item/arrows.eng")).toBe(false);
    });

    it("leaves unrelated engines untouched when the item is absent", async () => {
      const client = makeClientWithItems([itemEngine("longsword", "id-sword"), customEngine("id-sword--quantity", 1)]);
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueItemDelete(actor as never, "absent-item");
      await manager.flush(actor as never);

      const payload = vi.mocked(client.updateCharacter).mock.calls[0][0];
      expect(hasEngine(payload, "tabula/item/longsword.eng")).toBe(true);
      expect(hasEngine(payload, "id-sword--quantity")).toBe(true);
      expect(hasEngine(payload, "character_hit-points_current")).toBe(true);
    });

    it("does not push when the delete slug is empty", async () => {
      const client = makeClientWithItems([itemEngine("longsword", "id-sword")]);
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueItemDelete(actor as never, "");

      expect(vi.mocked(client.updateCharacter)).not.toHaveBeenCalled();
    });
  });

  describe("exportCampaignNotes", () => {
    it("creates a Campaign journal when none exists", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor();

      await manager.exportCampaignNotes(actor as never, "new notes");

      expect(vi.mocked(client.createCharacterJournal)).toHaveBeenCalledWith("char-123", "Campaign", "new notes");
      expect(vi.mocked(client.updateCharacterJournal)).not.toHaveBeenCalled();
    });

    it("updates the existing Campaign journal when one exists", async () => {
      const client = createMockClient({
        fetchCharacterJournals: vi.fn().mockResolvedValue([{ objectID: "j-existing", title: "Campaign" }]),
      });
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor();

      await manager.exportCampaignNotes(actor as never, "edited notes");

      expect(vi.mocked(client.updateCharacterJournal)).toHaveBeenCalledWith(
        "j-existing",
        "char-123",
        "Campaign",
        "edited notes"
      );
      expect(vi.mocked(client.createCharacterJournal)).not.toHaveBeenCalled();
    });

    it("does not hold the actor sync pause during the journal write", async () => {
      // The journal write touches no actor documents, so it must not suppress
      // hook queueing: a pause here silently dropped real edits (notably item
      // deletes) made while the write was in flight.
      let pauseHeldDuringWrite = true;
      const actor = createFlagTrackingActor();
      const client = createMockClient({
        fetchCharacterJournals: vi.fn().mockImplementation(() => {
          pauseHeldDuringWrite = isSyncActive(actor as never);
          return Promise.resolve([]);
        }),
      });
      const manager = new ExportManager(client as never);

      await manager.exportCampaignNotes(actor as never, "notes");

      expect(pauseHeldDuringWrite).toBe(false);
      expect(isSyncActive(actor as never)).toBe(false);
    });

    it("serializes concurrent journal writes so the entry is created once", async () => {
      const actor = createFlagTrackingActor();
      let calls = 0;
      const client = createMockClient({
        fetchCharacterJournals: vi.fn().mockImplementation(() => {
          calls += 1;
          // First caller sees no entry (would create); second must see the
          // first caller's entry (update instead of a duplicate create).
          const existing = calls > 1 ? [{ objectID: "j-new", title: "Campaign" }] : [];
          return Promise.resolve(existing);
        }),
      });
      const manager = new ExportManager(client as never);

      await Promise.all([
        manager.exportCampaignNotes(actor as never, "notes"),
        manager.exportCampaignNotes(actor as never, "notes"),
      ]);

      expect(vi.mocked(client.createCharacterJournal)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(client.updateCharacterJournal)).toHaveBeenCalledTimes(1);
    });

    it("skips the write when a different client is mid-sync", async () => {
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor();
      // Simulate a remote client's in-flight sync: a token this client did not set.
      await actor.setFlag(MODULE_ID, "syncActiveTokens", ["remote-client-token"]);

      await manager.exportCampaignNotes(actor as never, "notes");

      expect(vi.mocked(client.fetchCharacterJournals)).not.toHaveBeenCalled();
      expect(vi.mocked(client.createCharacterJournal)).not.toHaveBeenCalled();
      expect(vi.mocked(client.updateCharacterJournal)).not.toHaveBeenCalled();
    });

    it("does nothing when no token is configured", async () => {
      // No token in settings → the client reconciles to unauthenticated and the
      // campaign-notes push short-circuits (afterEach restores the token).
      configuredToken = "";
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor();

      await manager.exportCampaignNotes(actor as never, "notes");

      expect(vi.mocked(client.fetchCharacterJournals)).not.toHaveBeenCalled();
    });

    it("releases the lock even when the journal write throws", async () => {
      const client = createMockClient({
        fetchCharacterJournals: vi.fn().mockRejectedValue(new Error("boom")),
      });
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor();

      await manager.exportCampaignNotes(actor as never, "notes");

      // Error is swallowed (best-effort) and the lock is released.
      expect(isSyncActive(actor as never)).toBe(false);
    });
  });

  describe("auto-sync master write switch", () => {
    it("flush writes nothing to Demiplane when auto-sync is disabled", async () => {
      autoSyncEnabled = false;
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createMockActor();

      manager.queueChange(actor as never, "character_hit-points_current", 25);
      const result = await manager.flush(actor as never);

      expect(result.success).toBe(true);
      expect(client.updateCharacter).not.toHaveBeenCalled();
      expect(client.updateLastAccess).not.toHaveBeenCalled();
    });

    it("exportCampaignNotes writes no journal when auto-sync is disabled", async () => {
      autoSyncEnabled = false;
      const client = createMockClient();
      const manager = new ExportManager(client as never);
      const actor = createFlagTrackingActor();

      await manager.exportCampaignNotes(actor as never, "notes");

      expect(client.fetchCharacterJournals).not.toHaveBeenCalled();
      expect(client.createCharacterJournal).not.toHaveBeenCalled();
      expect(client.updateCharacterJournal).not.toHaveBeenCalled();
    });
  });
});
