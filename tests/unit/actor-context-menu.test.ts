import { describe, it, expect, beforeEach, vi } from "vitest";
import { installFoundryMocks, createMockActor } from "./foundry-mocks.js";
import {
  buildDisconnectContent,
  buildDisconnectFromDemiplaneOption,
  buildUpdateFromDemiplaneOption,
  canOpenSyncDialog,
} from "../../src/ui/actor-context-menu.js";
import { MODULE_ID } from "../../src/core/types.js";

// The token prompt is tested on its own; here it just yields a token or "".
const tokenPrompt = vi.hoisted(() => ({ ensureWorkingToken: vi.fn() }));
vi.mock("../../src/ui/token-dialog.js", () => tokenPrompt);

const CHARACTER_ID = "char-123";
const TOKEN = "token-abc";

function summary(overrides = {}) {
  return { itemsImported: 4, itemsSkipped: 0, unmapped: [], unresolvedChoices: [], errors: [], log: [], ...overrides };
}

function linkedActor(id: string) {
  const actor = createMockActor({ name: `Actor ${id}` });
  actor.id = id;
  actor.flags[MODULE_ID] = { characterId: CHARACTER_ID };
  actor.testUserPermission = () => false;
  return actor;
}

function entryElement(entryId: string) {
  return { dataset: { entryId } };
}

describe("actor-context-menu", () => {
  beforeEach(() => {
    installFoundryMocks();
    globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 } };
    globalThis.foundry.applications.api.DialogV2 = { confirm: vi.fn() };
    globalThis.game.user = { isGM: true };
    globalThis.game.actors.contents = [];
    globalThis.game.actors.get = (id) => globalThis.game.actors.contents.find((a) => a.id === id);
  });

  describe("canOpenSyncDialog", () => {
    it("denies unlinked actors", () => {
      expect(canOpenSyncDialog(createMockActor(), { isGM: true })).toBe(false);
    });

    it("denies when there is no user", () => {
      expect(canOpenSyncDialog(linkedActor("a"), null)).toBe(false);
      expect(canOpenSyncDialog(linkedActor("a"), undefined)).toBe(false);
    });

    it("allows GMs", () => {
      expect(canOpenSyncDialog(linkedActor("a"), { isGM: true })).toBe(true);
    });

    it("allows owners without GM status", () => {
      const actor = linkedActor("a");
      actor.testUserPermission = () => true;
      expect(canOpenSyncDialog(actor, { isGM: false })).toBe(true);
    });

    it("denies non-owners without GM status", () => {
      expect(canOpenSyncDialog(linkedActor("a"), { isGM: false })).toBe(false);
    });
  });

  describe("update option", () => {
    it("builds the labelled option", () => {
      const option = buildUpdateFromDemiplaneOption(vi.fn());
      expect(option.label).toBe("Update from Demiplane");
      expect(option.icon).toContain("fa-sync");
    });

    it("hides the option for unknown actors", () => {
      const option = buildUpdateFromDemiplaneOption(vi.fn());
      expect(option.visible(entryElement("missing"))).toBe(false);
    });

    it("hides the option for unlinked actors", () => {
      globalThis.game.actors.contents = [createMockActor({ name: "Orphan" })];
      globalThis.game.actors.contents[0].id = "orphan";
      const option = buildUpdateFromDemiplaneOption(vi.fn());
      expect(option.visible(entryElement("orphan"))).toBe(false);
    });

    it("shows the option to the GM for linked actors", () => {
      globalThis.game.actors.contents = [linkedActor("a1")];
      const option = buildUpdateFromDemiplaneOption(vi.fn());
      expect(option.visible(entryElement("a1"))).toBe(true);
    });

    it("greys (but keeps) the option while a sync is in flight", () => {
      const actor = linkedActor("a1");
      actor.flags[MODULE_ID] = { characterId: CHARACTER_ID, syncActiveTokens: ["in-flight"] };
      globalThis.game.actors.contents = [actor];
      const option = buildUpdateFromDemiplaneOption(vi.fn());

      // Still visible — greyed, not hidden. Reading classes requires the
      // visible() call first: it refreshes them as a side effect.
      expect(option.visible(entryElement("a1"))).toBe(true);
      expect(option.classes).toBe("demiplane-sync-disabled");
    });

    it("leaves classes empty when idle", () => {
      globalThis.game.actors.contents = [linkedActor("a1")];
      const option = buildUpdateFromDemiplaneOption(vi.fn());

      expect(option.visible(entryElement("a1"))).toBe(true);
      expect(option.classes).toBe("");
    });

    it("silently skips the click while syncing", async () => {
      const importCharacter = vi.fn();
      const actor = linkedActor("a1");
      actor.flags[MODULE_ID] = { characterId: CHARACTER_ID, syncActiveTokens: ["in-flight"] };
      globalThis.game.actors.contents = [actor];
      const option = buildUpdateFromDemiplaneOption(importCharacter);

      await option.onClick({}, entryElement("a1"));

      expect(importCharacter).not.toHaveBeenCalled();
      expect(globalThis.foundry.applications.api.DialogV2.confirm).not.toHaveBeenCalled();
      expect(globalThis.ui.notifications.error).not.toHaveBeenCalled();
      expect(globalThis.ui.notifications.warn).not.toHaveBeenCalled();
    });

    it("returns early on click when the actor is gone", async () => {
      const importCharacter = vi.fn();
      const option = buildUpdateFromDemiplaneOption(importCharacter);

      await option.onClick({}, entryElement("missing"));

      expect(importCharacter).not.toHaveBeenCalled();
      expect(globalThis.foundry.applications.api.DialogV2.confirm).not.toHaveBeenCalled();
    });

    it("stops without asking to confirm when no working token was given", async () => {
      const importCharacter = vi.fn();
      globalThis.game.actors.contents = [linkedActor("a1")];
      tokenPrompt.ensureWorkingToken.mockResolvedValue("");
      const option = buildUpdateFromDemiplaneOption(importCharacter);

      await option.onClick({}, entryElement("a1"));

      expect(globalThis.foundry.applications.api.DialogV2.confirm).not.toHaveBeenCalled();
      expect(importCharacter).not.toHaveBeenCalled();
    });

    it("returns early when the update is not confirmed", async () => {
      const importCharacter = vi.fn();
      globalThis.game.actors.contents = [linkedActor("a1")];
      tokenPrompt.ensureWorkingToken.mockResolvedValue(TOKEN);
      globalThis.foundry.applications.api.DialogV2.confirm.mockResolvedValue(false);
      const option = buildUpdateFromDemiplaneOption(importCharacter);

      await option.onClick({}, entryElement("a1"));

      expect(importCharacter).not.toHaveBeenCalled();
    });

    it("re-imports with wipe after the user confirms", async () => {
      const importCharacter = vi.fn().mockResolvedValue(summary({ errors: ["bad"] }));
      const actor = linkedActor("a1");
      globalThis.game.actors.contents = [actor];
      tokenPrompt.ensureWorkingToken.mockResolvedValue(TOKEN);
      globalThis.foundry.applications.api.DialogV2.confirm.mockResolvedValue(true);
      const option = buildUpdateFromDemiplaneOption(importCharacter);

      await option.onClick({}, entryElement("a1"));

      // The menu confirms then delegates; start/completion/error toasts are the
      // shared importLinkedCharacter's job now.
      expect(importCharacter).toHaveBeenCalledWith(actor, CHARACTER_ID, TOKEN, { wipe: "imported" });
    });
  });

  describe("disconnect option", () => {
    it("shows for a linked actor and grays while syncing", () => {
      const actor = linkedActor("a1");
      actor.flags[MODULE_ID] = { characterId: CHARACTER_ID, syncActiveTokens: ["in-flight"] };
      globalThis.game.actors.contents = [actor];
      const option = buildDisconnectFromDemiplaneOption(vi.fn());

      expect(option.label).toBe("Disconnect from Demiplane");
      expect(option.visible(entryElement("a1"))).toBe(true);
      expect(option.classes).toBe("demiplane-sync-disabled");
    });

    it("is hidden for an unlinked actor", () => {
      const actor = linkedActor("a1");
      actor.flags[MODULE_ID] = {};
      globalThis.game.actors.contents = [actor];

      expect(buildDisconnectFromDemiplaneOption(vi.fn()).visible(entryElement("a1"))).toBe(false);
    });

    it("does nothing while syncing", async () => {
      const disconnect = vi.fn();
      const actor = linkedActor("a1");
      actor.flags[MODULE_ID] = { characterId: CHARACTER_ID, syncActiveTokens: ["in-flight"] };
      globalThis.game.actors.contents = [actor];

      await buildDisconnectFromDemiplaneOption(disconnect).onClick({}, entryElement("a1"));

      expect(globalThis.foundry.applications.api.DialogV2.confirm).not.toHaveBeenCalled();
      expect(disconnect).not.toHaveBeenCalled();
    });

    it.each([false, null])("keeps the link when the user answers %j", async (answer) => {
      const disconnect = vi.fn();
      globalThis.game.actors.contents = [linkedActor("a1")];
      globalThis.foundry.applications.api.DialogV2.confirm.mockResolvedValue(answer);

      await buildDisconnectFromDemiplaneOption(disconnect).onClick({}, entryElement("a1"));

      expect(disconnect).not.toHaveBeenCalled();
    });

    it("disconnects after the user confirms, with Cancel as the default", async () => {
      const disconnect = vi.fn().mockResolvedValue(undefined);
      const actor = linkedActor("a1");
      globalThis.game.actors.contents = [actor];
      globalThis.foundry.applications.api.DialogV2.confirm.mockResolvedValue(true);

      await buildDisconnectFromDemiplaneOption(disconnect).onClick({}, entryElement("a1"));

      const dialog = globalThis.foundry.applications.api.DialogV2.confirm.mock.calls[0][0];
      expect(dialog.no.default).toBe(true);
      expect(disconnect).toHaveBeenCalledWith(actor);
      expect(globalThis.ui.notifications.info).toHaveBeenCalledWith(expect.stringContaining("no longer connected"));
    });

    it("explains that items stay and that connecting again replaces them, escaping the name", () => {
      const actor = linkedActor("a1");
      actor.name = "<b>Kyra</b>";

      const html = buildDisconnectContent(actor as never);

      expect(html).toContain("&lt;b&gt;Kyra&lt;/b&gt;");
      expect(html).not.toContain("<b>Kyra</b>");
      expect(html).toContain("stays");
      expect(html).toContain("replaces everything");
    });
  });
});
