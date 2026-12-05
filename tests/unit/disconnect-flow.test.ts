import { describe, it, expect, beforeEach, vi } from "vitest";
import { installFoundryMocks, createMockActor } from "./foundry-mocks.js";
import { disconnectLinkedCharacter } from "../../src/flows/disconnect-flow.js";
import { MODULE_ID } from "../../src/core/types.js";

const CHARACTER_ID = "char-123";

function linkedActor(flags: Record<string, unknown>) {
  const actor = createMockActor({ name: "Kyra", items: [{ id: "i1", name: "Longsword" }] });
  actor.flags[MODULE_ID] = { characterId: CHARACTER_ID, ...flags };
  const order: string[] = [];
  Object.assign(actor, {
    unsetFlag: vi.fn(async (_scope: string, key: string) => {
      order.push(key);
      delete actor.flags[MODULE_ID][key];
    }),
  });
  return { actor, order };
}

describe("disconnectLinkedCharacter", () => {
  let exportManager: { discardPending: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    installFoundryMocks();
    exportManager = { discardPending: vi.fn() };
  });

  it("removes every link flag, the link last, and keeps the items and other flags", async () => {
    const { actor, order } = linkedActor({
      lastUpdated: "2026-12-01",
      engineSig: "sig",
      importIssues: ["x"],
      choiceOverrides: { a: "b" },
      writeLevel: "session",
    });
    actor.flags[MODULE_ID].unrelated = "kept";

    await disconnectLinkedCharacter(actor as never, { exportManager } as never);

    expect(actor.flags[MODULE_ID]).toEqual({ unrelated: "kept" });
    expect(order.at(-1)).toBe("characterId");
    expect(order).toHaveLength(6); // only the flags that were set
    expect(Array.from(actor.items)).toHaveLength(1);
  });

  it("drops changes queued for the character before unlinking", async () => {
    const { actor } = linkedActor({});
    exportManager.discardPending.mockImplementation(() => {
      expect(actor.unsetFlag).not.toHaveBeenCalled();
    });

    await disconnectLinkedCharacter(actor as never, { exportManager } as never);

    expect(exportManager.discardPending).toHaveBeenCalledWith(CHARACTER_ID);
  });

  it("does nothing for an actor that isn't linked", async () => {
    const actor = createMockActor();
    actor.unsetFlag = vi.fn();

    await disconnectLinkedCharacter(actor as never, { exportManager } as never);

    expect(exportManager.discardPending).not.toHaveBeenCalled();
    expect(actor.unsetFlag).not.toHaveBeenCalled();
  });
});
