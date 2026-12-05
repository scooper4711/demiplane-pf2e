import { describe, it, expect, vi, beforeEach } from "vitest";
import { migrateWorldWriteLevel } from "../../src/sync/write-level-migration.js";

const MODULE_ID = "demiplane-pf2e";

/** A character with the given flags; setFlag records into them. */
function character(flags: Record<string, unknown>) {
  return {
    getFlag: (_scope: string, key: string) => flags[key],
    setFlag: vi.fn((_scope: string, key: string, value: unknown) => {
      flags[key] = value;
      return Promise.resolve();
    }),
  };
}

let worldLevel: unknown;
let actors: Array<ReturnType<typeof character>>;
let info: ReturnType<typeof vi.fn>;

function installGame(
  user: { id: string; isGM: boolean },
  users: Array<{ id: string; isGM: boolean; active: boolean }>
) {
  vi.stubGlobal("game", {
    user,
    users,
    actors: { contents: actors },
    settings: {
      get: (_scope: string, key: string) => (key === "syncWriteLevel" ? worldLevel : undefined),
      set: vi.fn((_scope: string, _key: string, value: unknown) => {
        worldLevel = value;
        return Promise.resolve(value);
      }),
    },
  });
}

const GM = { id: "gm-a", isGM: true, active: true };

describe("migrateWorldWriteLevel", () => {
  beforeEach(() => {
    worldLevel = "session";
    actors = [];
    info = vi.fn();
    vi.stubGlobal("ui", { notifications: { info } });
    installGame(GM, [GM]);
  });

  it("gives every linked character without a level the world's level, then retires it", async () => {
    const linked = character({ characterId: "c1" });
    const alreadySet = character({ characterId: "c2", writeLevel: "story" });
    const unlinked = character({});
    actors.push(linked, alreadySet, unlinked);

    expect(await migrateWorldWriteLevel()).toBe(1);

    expect(linked.setFlag).toHaveBeenCalledWith(MODULE_ID, "writeLevel", "session");
    expect(alreadySet.setFlag).not.toHaveBeenCalled();
    expect(unlinked.setFlag).not.toHaveBeenCalled();
    expect(worldLevel).toBe("read-only");
    expect(info).toHaveBeenCalledWith(expect.stringContaining('1 linked character kept the world\'s "Session mode"'));
  });

  it("counts several characters in the notice", async () => {
    actors.push(character({ characterId: "c1" }), character({ characterId: "c2" }));

    expect(await migrateWorldWriteLevel()).toBe(2);
    expect(info).toHaveBeenCalledWith(expect.stringContaining("2 linked characters"));
  });

  it("retires the world level quietly when no character is linked", async () => {
    actors.push(character({}));

    expect(await migrateWorldWriteLevel()).toBe(0);
    expect(worldLevel).toBe("read-only");
    expect(info).not.toHaveBeenCalled();
  });

  it.each([["read-only"], [undefined], ["garbage"]])("does nothing when the world level was %s", async (level) => {
    worldLevel = level;
    const linked = character({ characterId: "c1" });
    actors.push(linked);

    expect(await migrateWorldWriteLevel()).toBe(0);
    expect(linked.setFlag).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
  });

  it("runs only on the first active GM", async () => {
    const otherGM = { id: "gm-b", isGM: true, active: true };
    installGame(otherGM, [otherGM, GM]);
    actors.push(character({ characterId: "c1" }));

    expect(await migrateWorldWriteLevel()).toBe(0);
    expect(worldLevel).toBe("session");
  });

  it("ignores inactive GMs when choosing who runs it", async () => {
    const asleep = { id: "gm-0", isGM: true, active: false };
    installGame(GM, [asleep, GM]);
    actors.push(character({ characterId: "c1" }));

    expect(await migrateWorldWriteLevel()).toBe(1);
  });

  it("never runs on a player", async () => {
    const player = { id: "p1", isGM: false, active: true };
    installGame(player, [GM, player]);

    expect(await migrateWorldWriteLevel()).toBe(0);
    expect(worldLevel).toBe("session");
  });
});
