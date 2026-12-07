import { describe, it, expect, beforeAll, vi } from "vitest";
import { installFoundryMocks } from "./foundry-mocks.js";
import { DemiplaneClient } from "@scooper4711/demiplane-api";

vi.mock("@scooper4711/demiplane-api", () => ({
  DemiplaneClient: class {
    setToken(): void {}
    async validateToken(): Promise<void> {}
  },
  findCustomEngineByName: () => undefined,
  normalizeBearerToken: (raw: string) =>
    raw
      .trim()
      .replace(/^bearer(\s+|$)/i, "")
      .trim(),
}));

type HookCallback = (...args: unknown[]) => void;
type HookRegistration = [string, HookCallback];

/** A Hooks.on/once stand-in that remembers every registration in `log`. */
function recordingHook(log: HookRegistration[]): (event: string, callback: HookCallback) => number {
  return (event, callback) => log.push([event, callback]);
}

describe("module entrypoint", () => {
  // Plain arrays rather than vi.fn() call logs: vitest clears mocks between tests
  // (clearMocks defaults to true since v5), but the module registers its hooks
  // once, on import in beforeAll, and every test looks them up.
  const registeredOn: HookRegistration[] = [];
  const registeredOnce: HookRegistration[] = [];
  let button: { addEventListener: ReturnType<typeof vi.fn> };
  let actionButtons: { querySelector: ReturnType<typeof vi.fn>; appendChild: ReturnType<typeof vi.fn> };

  beforeAll(async () => {
    installFoundryMocks();
    // Node has no DOM; directory-icon probes `instanceof HTMLElement`, so a
    // stand-in constructor is enough for those checks to resolve false.
    vi.stubGlobal("HTMLElement", class FakeHTMLElement {});
    globalThis.game.settings.registerMenu = vi.fn();
    const hooks = (globalThis as unknown as { Hooks: { on: unknown; once: unknown } }).Hooks;
    hooks.on = recordingHook(registeredOn);
    hooks.once = recordingHook(registeredOnce);
    button = { addEventListener: vi.fn() };
    actionButtons = { querySelector: vi.fn().mockReturnValue(null), appendChild: vi.fn() };
    (globalThis as unknown as { document: { createElement: ReturnType<typeof vi.fn> } }).document = {
      createElement: vi.fn(() => button),
    };
    globalThis.foundry.applications.api.DialogV2 = {
      input: vi.fn(),
      prompt: vi.fn().mockResolvedValue(undefined),
      confirm: vi.fn(),
    };
    globalThis.game.actors.contents = [];
    await import("../../src/module.js");
  });

  function onHook(event: string): ((...args: unknown[]) => void) | undefined {
    return registeredOn.find((c) => c[0] === event)?.[1];
  }

  function onHooks(event: string): Array<(...args: unknown[]) => void> {
    return registeredOn.filter((c) => c[0] === event).map((c) => c[1]);
  }

  /** A linked character at a level that writes, owned by nobody but the GM. */
  function writingActor() {
    const flags: Record<string, unknown> = { characterId: "uuid-writes", writeLevel: "story" };
    return { id: "w1", getFlag: (_s: string, key: string) => flags[key], testUserPermission: () => false };
  }

  /** Puts a writing character in the world, seen by a GM. */
  function worldWithWritingCharacter(): void {
    globalThis.game.actors.contents = [writingActor()];
    (globalThis as unknown as { game: { user: unknown } }).game.user = { id: "gm", isGM: true, can: () => true };
  }

  function onceHook(event: string): ((...args: unknown[]) => void) | undefined {
    return registeredOnce.find((c) => c[0] === event)?.[1];
  }

  it("registers the directory and context-menu hooks", () => {
    expect(typeof onHook("renderActorDirectory")).toBe("function");
    expect(typeof onHook("getActorContextOptions")).toBe("function");
  });

  it("adds the Update, Connect and Disconnect context menu entries", () => {
    const cb = onHook("getActorContextOptions");
    const items: Array<{ label: string }> = [];
    cb({}, items);
    expect(items.map((item) => item.label)).toEqual([
      "Update from Demiplane",
      "Connect to Demiplane",
      "Disconnect from Demiplane",
    ]);
  });

  it("renders an Import Demiplane Character directory button for GMs", () => {
    const cb = onHook("renderActorDirectory");
    const html = {
      querySelector: (sel: string) => (sel.includes("action-buttons") ? actionButtons : null),
    };
    (globalThis as unknown as { game: { user: { isGM: boolean; can: () => boolean } } }).game.user = {
      isGM: true,
      can: () => true,
    };
    cb({}, html);
    expect(actionButtons.appendChild).toHaveBeenCalledWith(button);
  });

  it("does not render the Import button without GM or create-actor permission", () => {
    const cb = onHook("renderActorDirectory");
    const html = {
      querySelector: (sel: string) => (sel.includes("action-buttons") ? actionButtons : null),
    };
    actionButtons.appendChild.mockClear();
    (globalThis as unknown as { game: { user: { isGM: boolean; can: () => boolean } } }).game.user = {
      isGM: false,
      can: () => false,
    };
    cb({}, html);
    expect(actionButtons.appendChild).not.toHaveBeenCalled();
  });

  it("runs init registration without throwing", async () => {
    await onceHook("init")?.();
    expect(onHook("renderSettingsConfig")).toBeDefined();
  });

  it("initializes the module on ready without a writing character or a stored token", async () => {
    await onceHook("ready")?.();

    expect(typeof onHook("createActor")).toBe("function");
    expect(typeof onHook("updateActor")).toBe("function");
    expect(typeof onHook("updateSetting")).toBe("function");
    // HookManager wiring registered its item hooks.
    expect(typeof onHook("updateItem")).toBe("function");
    expect(typeof onHook("createItem")).toBe("function");
    expect(typeof onHook("deleteItem")).toBe("function");
  });

  it("shows the pre-release warning when a linked character writes at ready", async () => {
    worldWithWritingCharacter();
    globalThis.game.modules.get = () => ({ version: "0.9.0-beta.1" });
    const prompt = globalThis.foundry.applications.api.DialogV2.prompt;
    prompt.mockClear();

    await onceHook("ready")?.();

    expect(prompt).toHaveBeenCalledWith(
      expect.objectContaining({ window: expect.objectContaining({ title: expect.stringContaining("Pre-Release") }) })
    );
    globalThis.game.actors.contents = [];
  });

  it("finishes initialization even while the pre-release warning is still open", async () => {
    worldWithWritingCharacter();
    globalThis.game.modules.get = () => ({ version: "0.9.0-beta.1" });
    const prompt = globalThis.foundry.applications.api.DialogV2.prompt;
    // The warning never resolves (user hasn't dismissed it). Initialization must
    // still complete so an import started meanwhile runs against wired singletons.
    prompt.mockClear();
    prompt.mockReturnValue(new Promise<void>(() => undefined));

    await onceHook("ready")?.();

    expect(prompt).toHaveBeenCalled();
    // HookManager and the rest registered despite the un-dismissed dialog.
    expect(typeof onHook("updateItem")).toBe("function");
    expect(typeof onHook("createItem")).toBe("function");
    expect(typeof onHook("deleteItem")).toBe("function");

    prompt.mockResolvedValue(undefined);
    globalThis.game.modules.get = () => undefined;
    globalThis.game.actors.contents = [];
  });

  it("does not warn a player about characters they don't own", async () => {
    worldWithWritingCharacter();
    (globalThis as unknown as { game: { user: unknown } }).game.user = { id: "p1", isGM: false, can: () => false };
    globalThis.game.modules.get = () => ({ version: "0.9.0-beta.1" });
    vi.stubGlobal("CONST", { DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 } });
    const prompt = globalThis.foundry.applications.api.DialogV2.prompt;
    prompt.mockClear();

    await onceHook("ready")?.();

    expect(prompt).not.toHaveBeenCalled();
    globalThis.game.modules.get = () => undefined;
    globalThis.game.actors.contents = [];
  });

  it("moves the retired world level onto linked characters at ready", async () => {
    const unstamped = {
      id: "u1",
      getFlag: (_s: string, key: string) => (key === "characterId" ? "uuid-u" : undefined),
      setFlag: vi.fn().mockResolvedValue(undefined),
    };
    globalThis.game.actors.contents = [unstamped];
    (globalThis as unknown as { game: Record<string, unknown> }).game.user = { id: "gm", isGM: true, can: () => true };
    (globalThis as unknown as { game: Record<string, unknown> }).game.users = [{ id: "gm", isGM: true, active: true }];
    await globalThis.game.settings.set("demiplane-pf2e", "syncWriteLevel", "session");

    await onceHook("ready")?.();

    expect(unstamped.setFlag).toHaveBeenCalledWith("demiplane-pf2e", "writeLevel", "session");
    expect(globalThis.game.settings.get("demiplane-pf2e", "syncWriteLevel")).toBe("read-only");
    delete (globalThis as unknown as { game: Record<string, unknown> }).game.users;
    globalThis.game.actors.contents = [];
  });

  it("keeps starting up when moving the world level fails", async () => {
    globalThis.game.actors.contents = [];
    (globalThis as unknown as { game: Record<string, unknown> }).game.user = { id: "gm", isGM: true, can: () => true };
    (globalThis as unknown as { game: Record<string, unknown> }).game.users = [{ id: "gm", isGM: true, active: true }];
    await globalThis.game.settings.set("demiplane-pf2e", "syncWriteLevel", "story");
    const set = globalThis.game.settings.set;
    globalThis.game.settings.set = vi.fn().mockRejectedValue(new Error("no write"));

    await expect(onceHook("ready")?.()).resolves.toBeUndefined();

    globalThis.game.settings.set = set;
    await globalThis.game.settings.set("demiplane-pf2e", "syncWriteLevel", "read-only");
    delete (globalThis as unknown as { game: Record<string, unknown> }).game.users;
  });

  it.each([
    ["1.0.0", false],
    ["#{VERSION}#", true],
    ["2.1.0-beta.3", true],
    [undefined, false],
  ])("warns at ready only for beta and development builds (version %j)", async (version, shouldWarn) => {
    worldWithWritingCharacter();
    globalThis.game.modules.get = () => (version === undefined ? undefined : { version });
    const prompt = globalThis.foundry.applications.api.DialogV2.prompt;
    prompt.mockClear();

    await onceHook("ready")?.();

    if (shouldWarn) {
      expect(prompt).toHaveBeenCalledWith(
        expect.objectContaining({ window: expect.objectContaining({ title: expect.stringContaining("Pre-Release") }) })
      );
    } else {
      expect(prompt).not.toHaveBeenCalled();
    }
    globalThis.game.modules.get = () => undefined;
    globalThis.game.actors.contents = [];
  });

  it("stores a newly configured token on clientSettingChanged", async () => {
    const setToken = vi.spyOn(DemiplaneClient.prototype, "setToken");
    await onceHook("ready")?.();
    await globalThis.game.settings.set("demiplane-pf2e", "demiplaneToken", "tok-1");
    setToken.mockClear();

    for (const cb of onHooks("clientSettingChanged")) {
      await cb("demiplane-pf2e.debugImport");
    }
    expect(setToken).not.toHaveBeenCalled();

    for (const cb of onHooks("clientSettingChanged")) {
      await cb("demiplane-pf2e.demiplaneToken");
    }

    expect(setToken).toHaveBeenCalledWith("tok-1");
    setToken.mockRestore();
    await globalThis.game.settings.set("demiplane-pf2e", "demiplaneToken", "");
  });

  describe("shared token removal on ready", () => {
    function stubLegacyToken(getSetting: () => unknown): void {
      (globalThis.game.settings as unknown as { storage: unknown }).storage = { get: () => ({ getSetting }) };
      (globalThis as unknown as { game: { user: unknown } }).game.user = { isGM: true, can: () => true };
    }

    it("tells the GM when the shared world token was removed", async () => {
      const info = vi.spyOn(globalThis.ui.notifications, "info");
      stubLegacyToken(() => ({ value: '"old"', delete: vi.fn().mockResolvedValue(undefined) }));

      await onceHook("ready")?.();
      await vi.waitFor(() => expect(info).toHaveBeenCalledWith(expect.stringContaining("shared Demiplane token")));

      info.mockRestore();
      await globalThis.game.settings.set("demiplane-pf2e", "demiplaneToken", "");
    });

    it("keeps starting up when removing the shared token fails", async () => {
      const info = vi.spyOn(globalThis.ui.notifications, "info");
      const getSetting = vi.fn(() => {
        throw new Error("storage unavailable");
      });
      stubLegacyToken(getSetting);

      await onceHook("ready")?.();
      await vi.waitFor(() => expect(getSetting).toHaveBeenCalled());

      expect(info).not.toHaveBeenCalledWith(expect.stringContaining("shared Demiplane token"));
      info.mockRestore();
    });
  });

  it("ignores unrelated setting updates", async () => {
    await onceHook("ready")?.();
    const prompt = globalThis.foundry.applications.api.DialogV2.prompt;
    prompt.mockClear();

    for (const cb of onHooks("updateSetting")) {
      await cb({ key: "demiplane-pf2e.debugImport" });
    }

    expect(prompt).not.toHaveBeenCalled();
  });

  it("reconciles duplicate links on createActor", async () => {
    await onceHook("ready")?.();
    const ui = globalThis.ui;
    ui.notifications.warn.mockClear();

    await onHook("createActor")?.({ getFlag: () => undefined });

    expect(ui.notifications.warn).not.toHaveBeenCalled();
  });

  it("reconciles duplicate links when module flags change", async () => {
    await onceHook("ready")?.();
    const flags = { "demiplane-pf2e": { characterId: "uuid-1" } };
    const first = { id: "a1", getFlag: (_s, key) => (key === "characterId" ? "uuid-1" : undefined) };
    const copy = {
      id: "a2",
      getFlag: (_s, key) => (key === "characterId" ? "uuid-1" : undefined),
      unsetFlag: vi.fn().mockResolvedValue(undefined),
    };
    globalThis.game.actors.contents = [first, copy];
    const ui = globalThis.ui;
    ui.notifications.warn.mockClear();

    // Several updateActor hooks exist (sync queueing, sidebar badge, guard);
    // the guard is the one that reconciles on module-flag changes.
    for (const cb of onHooks("updateActor")) {
      await cb(copy, { flags });
    }

    expect(copy.unsetFlag).toHaveBeenCalledWith("demiplane-pf2e", "characterId");
    expect(ui.notifications.warn).toHaveBeenCalled();
    globalThis.game.actors.contents = [];
  });

  it("skips duplicate reconciliation for unrelated actor updates", async () => {
    await onceHook("ready")?.();
    const ui = globalThis.ui;
    ui.notifications.warn.mockClear();

    for (const cb of onHooks("updateActor")) {
      await cb({ id: "a1" }, { name: "renamed" });
    }

    expect(ui.notifications.warn).not.toHaveBeenCalled();
  });

  it("returns from the import click when the dialog is cancelled", async () => {
    const cb = onHook("renderActorDirectory");
    const html = {
      querySelector: (sel: string) => (sel.includes("action-buttons") ? actionButtons : null),
    };
    (globalThis as unknown as { game: { user: { isGM: boolean; can: () => boolean } } }).game.user = {
      isGM: true,
      can: () => true,
    };
    globalThis.Actor.create.mockClear();
    cb({}, html);

    const click = button.addEventListener.mock.calls.find((c) => c[0] === "click")?.[1];
    globalThis.foundry.applications.api.DialogV2.input.mockResolvedValue(null);
    await click();

    expect(globalThis.Actor.create).not.toHaveBeenCalled();
  });

  it("ignores non-array context menu payloads", () => {
    const cb = onHook("getActorContextOptions");
    expect(() => cb({}, {})).not.toThrow();
  });
});

describe("isPreReleaseVersion", () => {
  async function subject() {
    const module = await import("../../src/module.js");
    return module.isPreReleaseVersion;
  }

  it.each([["0.9.0-beta.1"], ["1.0.0-BETA.2"], ["beta"], ["#{VERSION}#"]])(
    "treats %j as pre-release",
    async (version) => {
      expect((await subject())(version)).toBe(true);
    }
  );

  it.each([["1.0.0"], [""], [null], [undefined]])("treats %j as a release build", async (version) => {
    expect((await subject())(version)).toBe(false);
  });
});
