import { describe, it, expect, beforeEach, vi } from "vitest";
import { installFoundryMocks, createMockActor } from "./foundry-mocks.js";
import { MODULE_ID } from "../../src/core/types.js";

const tokenPrompt = vi.hoisted(() => ({ ensureWorkingToken: vi.fn() }));
vi.mock("../../src/ui/token-dialog.js", () => tokenPrompt);
const preview = vi.hoisted(() => ({ previewCharacter: vi.fn() }));
vi.mock("../../src/ui/character-preview.js", () => preview);

import {
  buildConfirmContent,
  buildLinkPromptContent,
  canConnectToDemiplane,
  connectActorToDemiplane,
  hasSameItems,
} from "../../src/ui/connect-flow.js";
import { buildConnectToDemiplaneOption } from "../../src/ui/actor-context-menu.js";

const UUID = "123e4567-e89b-12d3-a456-426614174000";
const LINK = `https://app.demiplane.com/nexus/pathfinder2e/character-sheet/${UUID}`;
const TOKEN = "tok";
const FOUND = { found: true, name: "Valeros", level: 5 };
const PLAYER = { id: "u1", isGM: false };

function summary(overrides = {}) {
  return { itemsImported: 9, itemsSkipped: 0, unmapped: [], unresolvedChoices: [], errors: [], log: [], ...overrides };
}

function playerCharacter(items: Array<Record<string, unknown>> = [], owner = true) {
  const actor = createMockActor({ name: "Hero", items });
  Object.assign(actor, {
    id: "a1",
    type: "character",
    testUserPermission: vi.fn(() => owner),
    unsetFlag: vi.fn(async (_scope: string, key: string) => {
      delete actor.flags[MODULE_ID]?.[key];
    }),
  });
  actor.setFlag = vi.fn(async (scope: string, key: string, value: unknown) => {
    actor.flags[scope] = { ...actor.flags[scope], [key]: value };
  });
  return actor;
}

describe("connect-flow", () => {
  let input: ReturnType<typeof vi.fn>;
  let confirm: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    installFoundryMocks();
    globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 } };
    globalThis.game.user = PLAYER;
    globalThis.game.actors.contents = [];
    input = vi.fn().mockResolvedValue({ characterLink: LINK });
    confirm = vi.fn().mockResolvedValue(true);
    globalThis.foundry.applications.api.DialogV2 = { input, confirm };
    tokenPrompt.ensureWorkingToken.mockClear().mockResolvedValue(TOKEN);
    preview.previewCharacter.mockClear().mockResolvedValue(FOUND);
  });

  describe("canConnectToDemiplane", () => {
    it("allows the owner of an unlinked player character", () => {
      expect(canConnectToDemiplane(playerCharacter(), PLAYER)).toBe(true);
    });

    it.each([
      ["no user", (a: ReturnType<typeof playerCharacter>) => a, undefined],
      ["an NPC", (a: ReturnType<typeof playerCharacter>) => Object.assign(a, { type: "npc" }), PLAYER],
      [
        "an already linked actor",
        (a: ReturnType<typeof playerCharacter>) => {
          a.flags[MODULE_ID] = { characterId: UUID };
          return a;
        },
        PLAYER,
      ],
    ])("refuses %s", (_label, prepare, user) => {
      expect(canConnectToDemiplane(prepare(playerCharacter()) as never, user as never)).toBe(false);
    });

    it("refuses a user who doesn't own the actor", () => {
      expect(canConnectToDemiplane(playerCharacter([], false), PLAYER)).toBe(false);
    });
  });

  it("connects an empty character with a plain confirmation and replaces everything", async () => {
    const importCharacter = vi.fn().mockResolvedValue(summary());
    const actor = playerCharacter();

    await connectActorToDemiplane(actor as never, importCharacter);

    expect(preview.previewCharacter).toHaveBeenCalledWith(UUID, TOKEN);
    expect(confirm.mock.calls[0]![0].content).toContain("Valeros");
    expect(actor.flags[MODULE_ID]?.characterId).toBe(UUID);
    expect(importCharacter).toHaveBeenCalledWith(actor, UUID, TOKEN, { wipe: "all" });
  });

  it("offers the write level beside the address, Read-only preselected", async () => {
    const actor = playerCharacter();

    await connectActorToDemiplane(actor as never, vi.fn().mockResolvedValue(summary()));

    const content = input.mock.calls[0]![0].content as string;
    expect(content).toContain('name="characterLink"');
    expect(content).toContain('name="writeLevel"');
    expect(content).toContain('<option value="read-only" selected>');
    expect(actor.flags[MODULE_ID]?.writeLevel).toBe("read-only");
  });

  it("stores the chosen level before the import runs", async () => {
    input.mockResolvedValue({ characterLink: LINK, writeLevel: "session" });
    const actor = playerCharacter();
    const importCharacter = vi.fn(async () => {
      expect(actor.flags[MODULE_ID]?.writeLevel).toBe("session");
      return summary();
    });

    await connectActorToDemiplane(actor as never, importCharacter);

    expect(importCharacter).toHaveBeenCalled();
  });

  it("wires the level hint when the prompt renders", async () => {
    const querySelector = vi.fn(() => null);
    input.mockImplementationOnce(async (opts: { render: (e: unknown, d: unknown) => void }) => {
      opts.render({}, { element: { querySelector } });
      return null;
    });

    await connectActorToDemiplane(playerCharacter() as never, vi.fn());

    expect(querySelector).toHaveBeenCalledWith(".demiplane-write-level");
  });

  it("keeps the chosen level when it asks again for the address", async () => {
    input
      .mockResolvedValueOnce({ characterLink: "nope", writeLevel: "full" })
      .mockResolvedValueOnce({ characterLink: LINK, writeLevel: "full" });

    await connectActorToDemiplane(playerCharacter() as never, vi.fn().mockResolvedValue(summary()));

    expect(input.mock.calls[1]![0].content).toContain('<option value="full" selected>');
  });

  it("asks again with the reason when the pasted link is wrong", async () => {
    input.mockResolvedValueOnce({ characterLink: "nope" }).mockResolvedValueOnce({ characterLink: LINK });

    await connectActorToDemiplane(playerCharacter() as never, vi.fn().mockResolvedValue(summary()));

    expect(input).toHaveBeenCalledTimes(2);
    expect(input.mock.calls[1]![0].content).toContain("doesn&#39;t look like a link");
  });

  describe("stops before changing anything", () => {
    async function expectUntouched(importCharacter: ReturnType<typeof vi.fn>, actor = playerCharacter()) {
      await connectActorToDemiplane(actor as never, importCharacter);
      expect(importCharacter).not.toHaveBeenCalled();
      expect(actor.setFlag).not.toHaveBeenCalled();
      expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    }

    it("when the link dialog is closed", async () => {
      input.mockResolvedValue(null);
      await expectUntouched(vi.fn());
      expect(tokenPrompt.ensureWorkingToken).not.toHaveBeenCalled();
    });

    it("when another actor already holds the character", async () => {
      const other = playerCharacter();
      Object.assign(other, { id: "other", name: "Other" });
      other.flags[MODULE_ID] = { characterId: UUID };
      globalThis.game.actors.contents = [other];

      await expectUntouched(vi.fn());
      expect(globalThis.ui.notifications.error).toHaveBeenCalledWith(expect.stringContaining('"Other"'));
    });

    it("when no working token was given", async () => {
      tokenPrompt.ensureWorkingToken.mockResolvedValue("");
      await expectUntouched(vi.fn());
      expect(preview.previewCharacter).not.toHaveBeenCalled();
    });

    it("when the character can't be read", async () => {
      preview.previewCharacter.mockResolvedValue({ found: false, message: "not yours" });
      await expectUntouched(vi.fn());
      expect(globalThis.ui.notifications.error).toHaveBeenCalledWith("not yours");
      expect(confirm).not.toHaveBeenCalled();
    });

    it("when the user cancels the confirmation", async () => {
      confirm.mockResolvedValue(false);
      await expectUntouched(vi.fn(), playerCharacter([{ id: "i1", name: "Longsword", type: "weapon" }]));
    });

    it("when ownership was lost while the dialogs were open", async () => {
      const actor = playerCharacter();
      confirm.mockImplementation(async () => {
        actor.testUserPermission.mockReturnValue(false);
        return true;
      });
      await expectUntouched(vi.fn(), actor);
    });
  });

  it("unlinks again when the import aborted", async () => {
    const actor = playerCharacter();

    await connectActorToDemiplane(actor as never, vi.fn().mockResolvedValue(summary({ aborted: true })));

    expect(actor.unsetFlag).toHaveBeenCalledWith(MODULE_ID, "characterId");
    expect(actor.unsetFlag).toHaveBeenCalledWith(MODULE_ID, "writeLevel");
    expect(actor.flags[MODULE_ID]?.importIssues).toEqual([]);
  });

  it("unlinks and reports when the import throws before deleting anything", async () => {
    const actor = playerCharacter([{ id: "i1", name: "Longsword", type: "weapon" }]);

    await connectActorToDemiplane(actor as never, vi.fn().mockRejectedValue(new Error("boom")));

    expect(actor.unsetFlag).toHaveBeenCalledWith(MODULE_ID, "characterId");
    expect(globalThis.ui.notifications.error).toHaveBeenCalledWith(
      expect.stringContaining("Nothing on the character was changed")
    );
  });

  it("stays linked when the import fails partway, so Update can finish", async () => {
    const actor = playerCharacter([{ id: "i1", name: "Longsword", type: "weapon" }]);
    const importCharacter = vi.fn(async () => {
      await actor.deleteEmbeddedDocuments("Item", ["i1"]);
      throw new Error("boom");
    });

    await connectActorToDemiplane(actor as never, importCharacter);

    expect(actor.unsetFlag).not.toHaveBeenCalled();
    expect(globalThis.ui.notifications.error).toHaveBeenCalledWith(expect.stringContaining("Update from Demiplane"));
  });

  it("stays linked when an empty actor was filled before the import threw", async () => {
    const items: Array<Record<string, unknown>> = [];
    const actor = playerCharacter(items);
    const importCharacter = vi.fn(async () => {
      items.push({ id: "new1", name: "Longsword", type: "weapon" });
      throw new Error("boom");
    });

    await connectActorToDemiplane(actor as never, importCharacter);

    expect(actor.unsetFlag).not.toHaveBeenCalled();
    expect(actor.flags[MODULE_ID]?.characterId).toBe(UUID);
    expect(globalThis.ui.notifications.error).toHaveBeenCalledWith(expect.stringContaining("Update from Demiplane"));
  });

  describe("hasSameItems", () => {
    it.each([
      [[], [], true],
      [["a"], ["a"], true],
      [[], ["a"], false],
      [["a"], [], false],
      [["a"], ["b"], false],
    ])("original %j, now %j: %s", (original, now, expected) => {
      const actor = playerCharacter(now.map((id) => ({ id, name: id })));
      expect(hasSameItems(actor as never, original)).toBe(expected);
    });
  });

  describe("buildConfirmContent", () => {
    it("warns that every item is deleted, escaping names and summarizing long lists", () => {
      const items = Array.from({ length: 10 }, (_, i) => ({ id: `i${i}`, name: `<b>Item ${i}</b>` }));
      const html = buildConfirmContent(playerCharacter(items) as never, { ...FOUND, name: "<i>Val</i>" });

      expect(html).toContain("will be deleted");
      expect(html).toContain("10 items");
      expect(html).toContain("and 2 more");
      expect(html).toContain("&lt;i&gt;Val&lt;/i&gt;");
      expect(html).not.toContain("<b>Item");
    });

    it("lists every name when there are only a few", () => {
      const html = buildConfirmContent(playerCharacter([{ id: "i1", name: "Rope" }]) as never, FOUND);

      expect(html).toContain("1 item: Rope.");
    });
  });

  it("shows the problem above the link box only when there is one", () => {
    expect(buildLinkPromptContent("")).not.toContain("demiplane-token-reason");
    expect(buildLinkPromptContent("bad <link>")).toContain("bad &lt;link&gt;");
  });

  describe("buildConnectToDemiplaneOption", () => {
    it("is visible only for actors the user can connect, and runs the flow", async () => {
      const actor = playerCharacter();
      globalThis.game.actors.get = vi.fn((id: string) => (id === "a1" ? actor : undefined));
      const importCharacter = vi.fn().mockResolvedValue(summary());
      const option = buildConnectToDemiplaneOption(importCharacter);

      expect(option.visible({ dataset: { entryId: "a1" } } as never)).toBe(true);
      expect(option.visible({ dataset: { entryId: "missing" } } as never)).toBe(false);

      await option.onClick({} as never, { dataset: { entryId: "a1" } } as never);
      expect(importCharacter).toHaveBeenCalled();
    });

    it("does nothing on click for an actor that can't be connected", async () => {
      globalThis.game.actors.get = vi.fn(() => undefined);
      const option = buildConnectToDemiplaneOption(vi.fn());

      await option.onClick({} as never, { dataset: { entryId: "x" } } as never);

      expect(input).not.toHaveBeenCalled();
    });
  });
});
