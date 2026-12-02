import { describe, it, expect, vi } from "vitest";
import { NOT_PATHFINDER_MESSAGE } from "../../src/core/config.js";
import { NOT_YOUR_CHARACTER_MESSAGE, previewCharacter } from "../../src/ui/character-preview.js";

const ID = "123e4567-e89b-12d3-a456-426614174000";
const PF2E = { engines: [], engineCacheIdsBySource: { "pathfinder2e-v2": [] } };

function fakeClient(read: () => Promise<unknown>) {
  return { setToken: vi.fn(), fetchCharacterData: vi.fn(read) };
}

describe("previewCharacter", () => {
  it("returns the name and level with the given token", async () => {
    const client = fakeClient(async () => ({ name: "Valeros", level: 5, ...PF2E }));

    const preview = await previewCharacter(ID, "tok", client as never);

    expect(preview).toEqual({ found: true, name: "Valeros", level: 5 });
    expect(client.setToken).toHaveBeenCalledWith("tok");
  });

  it("falls back when Demiplane has no name or level", async () => {
    const preview = await previewCharacter(ID, "tok", fakeClient(async () => ({ ...PF2E })) as never);

    expect(preview).toEqual({ found: true, name: "Unnamed character", level: 1 });
  });

  it("refuses a character from another game", async () => {
    const client = fakeClient(async () => ({
      name: "Kara",
      engines: [],
      engineCacheIdsBySource: { common: [], "daggerheart-v1": [] },
    }));

    expect(await previewCharacter(ID, "tok", client as never)).toEqual({
      found: false,
      message: NOT_PATHFINDER_MESSAGE,
    });
  });

  it("explains that another account owns a character it can't find", async () => {
    const client = fakeClient(async () => {
      throw new Error(`Character not found: ${ID}`);
    });

    expect(await previewCharacter(ID, "tok", client as never)).toEqual({
      found: false,
      message: NOT_YOUR_CHARACTER_MESSAGE,
    });
  });

  it("translates other failures", async () => {
    const client = fakeClient(async () => {
      throw new Error("GraphQL errors: unauthorized");
    });

    const preview = await previewCharacter(ID, "tok", client as never);

    expect(preview.found).toBe(false);
    expect(preview.found ? "" : preview.message).toContain("rejected your token");
  });
});
