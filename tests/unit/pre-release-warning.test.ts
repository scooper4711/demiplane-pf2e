import { describe, it, expect, vi, beforeEach } from "vitest";
import { isPreReleaseVersion, warnAtStartup, warnOnLevelChange } from "../../src/ui/pre-release-warning.js";

let prompt: ReturnType<typeof vi.fn>;
let version: string | undefined;

function actor(flags: Record<string, unknown>, ownedByUser = false) {
  return { getFlag: (_s: string, key: string) => flags[key], testUserPermission: () => ownedByUser };
}

function installGame(user: { isGM: boolean } | undefined, actors: unknown[]) {
  vi.stubGlobal("game", {
    user,
    actors: { contents: actors },
    modules: { get: () => (version === undefined ? undefined : { version }) },
  });
}

describe("pre-release-warning", () => {
  beforeEach(() => {
    version = "1.4.0-beta.2";
    prompt = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("foundry", { applications: { api: { DialogV2: { prompt } } } });
    vi.stubGlobal("CONST", { DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 } });
    installGame({ isGM: false }, []);
  });

  describe("isPreReleaseVersion", () => {
    it.each([
      ["1.0.0", false],
      ["#{VERSION}#", true],
      ["2.1.0-BETA.3", true],
      ["unreleased-caa34c5", true],
      ["unreleased-caa34c5-dirty", true],
      ["", false],
      [null, false],
    ])("%j → %s", (value, expected) => {
      expect(isPreReleaseVersion(value)).toBe(expected);
    });
  });

  describe("warnAtStartup", () => {
    it("warns an owner whose linked character writes", () => {
      installGame({ isGM: false }, [actor({ characterId: "c1", writeLevel: "session" }, true)]);
      warnAtStartup();
      expect(prompt).toHaveBeenCalledTimes(1);
    });

    it("warns a GM about any linked character that writes", () => {
      installGame({ isGM: true }, [actor({ characterId: "c1", writeLevel: "story" })]);
      warnAtStartup();
      expect(prompt).toHaveBeenCalledTimes(1);
    });

    it("stays quiet for characters the player doesn't own", () => {
      installGame({ isGM: false }, [actor({ characterId: "c1", writeLevel: "full" })]);
      warnAtStartup();
      expect(prompt).not.toHaveBeenCalled();
    });

    it("stays quiet when every linked character is Read-only or unlinked", () => {
      installGame({ isGM: true }, [actor({ characterId: "c1" }), actor({ writeLevel: "full" })]);
      warnAtStartup();
      expect(prompt).not.toHaveBeenCalled();
    });

    it("stays quiet without a signed-in user", () => {
      installGame(undefined, [actor({ characterId: "c1", writeLevel: "full" })]);
      warnAtStartup();
      expect(prompt).not.toHaveBeenCalled();
    });

    it("stays quiet on a release build", () => {
      version = "1.4.0";
      installGame({ isGM: true }, [actor({ characterId: "c1", writeLevel: "full" })]);
      warnAtStartup();
      expect(prompt).not.toHaveBeenCalled();
    });
  });

  describe("warnOnLevelChange", () => {
    it("warns when a character starts writing", () => {
      warnOnLevelChange("read-only", "story");
      expect(prompt).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["story", "full"],
      ["full", "read-only"],
      ["read-only", "read-only"],
    ] as const)("stays quiet from %s to %s", (from, to) => {
      warnOnLevelChange(from, to);
      expect(prompt).not.toHaveBeenCalled();
    });

    it("stays quiet on a release build", () => {
      version = undefined;
      warnOnLevelChange("read-only", "full");
      expect(prompt).not.toHaveBeenCalled();
    });
  });
});
