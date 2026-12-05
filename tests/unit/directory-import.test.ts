import { describe, it, expect, beforeEach, vi } from "vitest";
import { installFoundryMocks, createMockActor } from "./foundry-mocks.js";
import { buildImportPromptContent, canImportCharacters, onImportButtonClick } from "../../src/ui/directory-import.js";
import { DEMIPLANE_SHEET_BASE } from "../../src/core/config.js";
import { MODULE_ID } from "../../src/core/types.js";

// The token prompt is tested on its own; here it just yields a token or "".
const tokenPrompt = vi.hoisted(() => ({ ensureWorkingToken: vi.fn() }));
vi.mock("../../src/ui/token-dialog.js", () => tokenPrompt);
const preview = vi.hoisted(() => ({ previewCharacter: vi.fn() }));
vi.mock("../../src/ui/character-preview.js", () => preview);

const UUID = "123e4567-e89b-12d3-a456-426614174000";
const TOKEN = "token-abc";

function summary(overrides = {}) {
  return { itemsImported: 2, itemsSkipped: 0, unmapped: [], unresolvedChoices: [], errors: [], log: [], ...overrides };
}

function linkedActor(id: string, characterId: string) {
  const actor = createMockActor({ name: `Actor ${id}` });
  actor.id = id;
  actor.flags[MODULE_ID] = { characterId };
  return actor;
}

describe("directory-import", () => {
  beforeEach(() => {
    installFoundryMocks();
    globalThis.foundry.applications.api.DialogV2 = { input: vi.fn() };
    globalThis.Actor.create = vi.fn();
  });

  describe("buildImportPromptContent", () => {
    it("names the characterRef field and hints the sheet URL", () => {
      const content = buildImportPromptContent();
      expect(content).toContain('name="characterRef"');
      expect(content).toContain(DEMIPLANE_SHEET_BASE);
    });

    it("offers the write level, Read-only preselected", () => {
      const content = buildImportPromptContent();
      expect(content).toContain('name="writeLevel"');
      expect(content).toContain('<option value="read-only" selected>');
    });
  });

  describe("canImportCharacters", () => {
    it("allows GMs", () => {
      expect(canImportCharacters({ isGM: true })).toBe(true);
    });

    it("allows users with actor-create permission", () => {
      expect(canImportCharacters({ isGM: false, can: () => true })).toBe(true);
    });

    it.each([[null], [undefined], [{ isGM: false, can: () => false }]])("denies %j", (user) => {
      expect(canImportCharacters(user)).toBe(false);
    });
  });

  describe("onImportButtonClick", () => {
    function dialogInput(result) {
      globalThis.foundry.applications.api.DialogV2.input.mockResolvedValue(result);
    }

    it("returns silently when the dialog is cancelled", async () => {
      const importCharacter = vi.fn();
      dialogInput(null);

      await onImportButtonClick(importCharacter);

      expect(importCharacter).not.toHaveBeenCalled();
      expect(globalThis.Actor.create).not.toHaveBeenCalled();
    });

    it("reports an invalid character reference", async () => {
      const importCharacter = vi.fn();
      dialogInput({ characterRef: "  garbage  " });

      await onImportButtonClick(importCharacter);

      expect(globalThis.ui.notifications.error).toHaveBeenCalledWith(
        expect.stringContaining("doesn't look like a link")
      );
      expect(importCharacter).not.toHaveBeenCalled();
    });

    it("refuses a character that is already linked elsewhere", async () => {
      const importCharacter = vi.fn();
      dialogInput({ characterRef: UUID });
      globalThis.game.actors.contents = [linkedActor("a1", UUID)];

      await onImportButtonClick(importCharacter);

      expect(globalThis.ui.notifications.error).toHaveBeenCalledWith(expect.stringContaining("already linked"));
      expect(importCharacter).not.toHaveBeenCalled();
    });

    it("creates nothing when no working token was given", async () => {
      const importCharacter = vi.fn();
      dialogInput({ characterRef: UUID });
      globalThis.game.actors.contents = [];
      tokenPrompt.ensureWorkingToken.mockResolvedValue("");

      await onImportButtonClick(importCharacter);

      expect(globalThis.Actor.create).not.toHaveBeenCalled();
      expect(importCharacter).not.toHaveBeenCalled();
    });

    it("creates nothing when the character can't be read", async () => {
      const importCharacter = vi.fn();
      dialogInput({ characterRef: UUID });
      globalThis.game.actors.contents = [];
      tokenPrompt.ensureWorkingToken.mockResolvedValue(TOKEN);
      preview.previewCharacter.mockResolvedValue({ found: false, message: "not yours" });

      await onImportButtonClick(importCharacter);

      expect(globalThis.ui.notifications.error).toHaveBeenCalledWith("not yours");
      expect(globalThis.Actor.create).not.toHaveBeenCalled();
    });

    it("returns silently when actor creation fails", async () => {
      const importCharacter = vi.fn();
      dialogInput({ characterRef: UUID });
      globalThis.game.actors.contents = [];
      tokenPrompt.ensureWorkingToken.mockResolvedValue(TOKEN);
      preview.previewCharacter.mockResolvedValue({ found: true, name: "Valeros", level: 5 });
      globalThis.Actor.create.mockResolvedValue(null);

      await onImportButtonClick(importCharacter);

      expect(importCharacter).not.toHaveBeenCalled();
    });

    it("links the new actor and delegates the import", async () => {
      const importCharacter = vi.fn().mockResolvedValue(summary({ itemsImported: 5 }));
      dialogInput({ characterRef: `  ${UUID}  ` });
      globalThis.game.actors.contents = [];
      tokenPrompt.ensureWorkingToken.mockResolvedValue(TOKEN);
      preview.previewCharacter.mockResolvedValue({ found: true, name: "Valeros", level: 5 });
      const actor = createMockActor({ name: "Importing..." });
      globalThis.Actor.create.mockResolvedValue(actor);

      await onImportButtonClick(importCharacter);

      expect(globalThis.Actor.create).toHaveBeenCalledWith({ name: "Importing...", type: "character" });
      expect(actor.setFlag).toHaveBeenCalledWith(MODULE_ID, "characterId", UUID);
      expect(actor.setFlag).toHaveBeenCalledWith(MODULE_ID, "writeLevel", "read-only");
      // Start/completion toasts are the shared importLinkedCharacter's job now,
      // so the button flow just links and delegates.
      expect(importCharacter).toHaveBeenCalledWith(actor, UUID, TOKEN);
      expect(actor.delete).not.toHaveBeenCalled();
    });

    it("stores the chosen level before linking, and wires the level hint", async () => {
      const importCharacter = vi.fn().mockResolvedValue(summary());
      const querySelector = vi.fn(() => null);
      globalThis.foundry.applications.api.DialogV2.input.mockImplementation(
        async (opts: { render: (e: unknown, d: unknown) => void }) => {
          opts.render({}, { element: { querySelector } });
          return { characterRef: UUID, writeLevel: "story" };
        }
      );
      globalThis.game.actors.contents = [];
      tokenPrompt.ensureWorkingToken.mockResolvedValue(TOKEN);
      preview.previewCharacter.mockResolvedValue({ found: true, name: "Valeros", level: 5 });
      const actor = createMockActor({ name: "Importing..." });
      globalThis.Actor.create.mockResolvedValue(actor);

      await onImportButtonClick(importCharacter);

      expect(querySelector).toHaveBeenCalledWith(".demiplane-write-level");
      const keys = actor.setFlag.mock.calls.map((call: unknown[]) => call[1]);
      expect(keys).toEqual(["writeLevel", "characterId"]);
      expect(actor.setFlag).toHaveBeenCalledWith(MODULE_ID, "writeLevel", "story");
    });

    it("removes the placeholder actor when the import aborted", async () => {
      const importCharacter = vi.fn().mockResolvedValue(summary({ aborted: true }));
      dialogInput({ characterRef: UUID });
      globalThis.game.actors.contents = [];
      tokenPrompt.ensureWorkingToken.mockResolvedValue(TOKEN);
      preview.previewCharacter.mockResolvedValue({ found: true, name: "Valeros", level: 5 });
      const actor = createMockActor({ name: "Importing..." });
      globalThis.Actor.create.mockResolvedValue(actor);

      await onImportButtonClick(importCharacter);

      expect(actor.delete).toHaveBeenCalled();
    });
  });
});
