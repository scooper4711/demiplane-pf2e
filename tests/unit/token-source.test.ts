import { describe, it, expect, afterEach, vi } from "vitest";
import { readConfiguredToken, removeLegacyWorldToken, syncClientToken } from "../../src/core/token-source.js";
import { MODULE_ID } from "../../src/core/types.js";

/** Minimal client stand-in that records the last token it was given. */
function createClientSpy() {
  const setToken = vi.fn();
  return { setToken, isAuthenticated: vi.fn() } as {
    setToken: typeof setToken;
    isAuthenticated: ReturnType<typeof vi.fn>;
  };
}

/** Stubs game.settings.get to return `value` for the demiplaneToken key. */
function stubTokenSetting(value: unknown): void {
  vi.stubGlobal("game", {
    settings: {
      get: (_moduleId: string, key: string) => (key === "demiplaneToken" ? value : undefined),
    },
  });
}

describe("token-source", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("readConfiguredToken", () => {
    it("normalizes the configured token (trim + strip Bearer)", () => {
      stubTokenSetting("  Bearer abc.def.ghi  ");
      expect(readConfiguredToken()).toBe("abc.def.ghi");
    });

    it("removes whitespace a copy picked up inside the token", () => {
      stubTokenSetting("Bearer abc.de\nf.g hi");
      expect(readConfiguredToken()).toBe("abc.def.ghi");
    });

    it("returns an empty string when the setting is unset", () => {
      stubTokenSetting(undefined);
      expect(readConfiguredToken()).toBe("");
    });
  });

  describe("syncClientToken", () => {
    it("pushes the normalized token into the client and reports it configured", () => {
      stubTokenSetting("Bearer abc.def.ghi");
      const client = createClientSpy();

      const configured = syncClientToken(client as never);

      expect(configured).toBe(true);
      expect(client.setToken).toHaveBeenCalledWith("abc.def.ghi");
    });

    it("clears the client and reports not-configured when the setting is empty", () => {
      // A blank/whitespace value must still call setToken so a token cleared
      // after startup clears the client rather than leaving a stale credential.
      stubTokenSetting("   ");
      const client = createClientSpy();

      const configured = syncClientToken(client as never);

      expect(configured).toBe(false);
      expect(client.setToken).toHaveBeenCalledWith("");
    });

    it("reconciles from the live setting on every call", () => {
      const client = createClientSpy();

      stubTokenSetting("");
      expect(syncClientToken(client as never)).toBe(false);

      stubTokenSetting("fresh-token");
      expect(syncClientToken(client as never)).toBe(true);
      expect(client.setToken).toHaveBeenLastCalledWith("fresh-token");
    });
  });

  it("reads from the demiplane-pf2e module namespace", () => {
    const get = vi.fn((_moduleId: string, _key: string) => "");
    vi.stubGlobal("game", { settings: { get } });

    readConfiguredToken();

    expect(get).toHaveBeenCalledWith(MODULE_ID, "demiplaneToken");
  });

  describe("removeLegacyWorldToken", () => {
    interface LegacyGame {
      browserToken?: string;
      canModify?: boolean;
      legacyValue?: unknown;
    }

    /** Stubs a game with this browser's token and an optional legacy world Setting document. */
    function stubLegacyGame({ browserToken = "", canModify = true, legacyValue }: LegacyGame) {
      const store = { token: browserToken };
      const legacyDelete = vi.fn().mockResolvedValue(undefined);
      const getSetting = vi.fn((key: string) =>
        legacyValue === undefined ? undefined : { key, value: legacyValue, delete: legacyDelete }
      );
      const set = vi.fn(async (_moduleId: string, _key: string, value: string) => {
        store.token = value;
      });
      vi.stubGlobal("game", {
        user: { can: (permission: string) => permission === "SETTINGS_MODIFY" && canModify },
        settings: {
          get: () => store.token,
          set,
          storage: { get: () => ({ getSetting }) },
        },
      });
      return { store, legacyDelete, getSetting, set };
    }

    it("does nothing for users who cannot modify world settings", async () => {
      const { getSetting, legacyDelete } = stubLegacyGame({ canModify: false, legacyValue: '"old"' });

      expect(await removeLegacyWorldToken()).toBe(false);
      expect(getSetting).not.toHaveBeenCalled();
      expect(legacyDelete).not.toHaveBeenCalled();
    });

    it("does nothing when no legacy world token exists", async () => {
      const { set } = stubLegacyGame({});

      expect(await removeLegacyWorldToken()).toBe(false);
      expect(set).not.toHaveBeenCalled();
    });

    it("moves a JSON-encoded legacy token into this browser and deletes the world copy", async () => {
      const { store, legacyDelete, getSetting } = stubLegacyGame({ legacyValue: '"Bearer old.jwt.value"' });

      expect(await removeLegacyWorldToken()).toBe(true);
      expect(getSetting).toHaveBeenCalledWith(`${MODULE_ID}.demiplaneToken`);
      expect(store.token).toBe("old.jwt.value");
      expect(legacyDelete).toHaveBeenCalled();
    });

    it("accepts an already-parsed legacy value", async () => {
      const { store } = stubLegacyGame({ legacyValue: "plain.jwt.value" });

      await removeLegacyWorldToken();

      expect(store.token).toBe("plain.jwt.value");
    });

    it("keeps this browser's own token and still deletes the world copy", async () => {
      const { store, legacyDelete, set } = stubLegacyGame({ browserToken: "mine", legacyValue: '"old"' });

      expect(await removeLegacyWorldToken()).toBe(true);
      expect(set).not.toHaveBeenCalled();
      expect(store.token).toBe("mine");
      expect(legacyDelete).toHaveBeenCalled();
    });

    it("deletes an empty or non-string legacy value without storing it", async () => {
      const { set, legacyDelete } = stubLegacyGame({ legacyValue: 42 });

      expect(await removeLegacyWorldToken()).toBe(true);
      expect(set).not.toHaveBeenCalled();
      expect(legacyDelete).toHaveBeenCalled();
    });
  });
});
