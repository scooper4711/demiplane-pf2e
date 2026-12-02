import { describe, it, expect, beforeEach, vi } from "vitest";
import { installFoundryMocks } from "./foundry-mocks.js";
import { MODULE_ID } from "../../src/core/types.js";

const core = vi.hoisted(() => ({ checkToken: vi.fn() }));
vi.mock("../../src/core/token-check.js", () => core);

import { buildTokenPromptContent, ensureWorkingToken, requestToken, showTokenHelp } from "../../src/ui/token-dialog.js";
import { TOKEN_EXTENSION_URL } from "../../src/ui/token-help.js";

const OK = { status: "ok", message: "" };
const REJECTED = { status: "rejected", message: "Demiplane didn't accept that token." };

describe("token-dialog", () => {
  let input: ReturnType<typeof vi.fn>;
  let prompt: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    installFoundryMocks();
    input = vi.fn();
    prompt = vi.fn().mockResolvedValue(undefined);
    globalThis.foundry.applications.api.DialogV2 = { input, prompt };
    core.checkToken.mockReset();
  });

  describe("ensureWorkingToken", () => {
    it("returns the stored token when Demiplane accepts it, without asking", async () => {
      await globalThis.game.settings.set(MODULE_ID, "demiplaneToken", "stored");
      core.checkToken.mockResolvedValue(OK);

      expect(await ensureWorkingToken()).toBe("stored");
      expect(input).not.toHaveBeenCalled();
    });

    it("asks for a new token when the stored one is rejected", async () => {
      await globalThis.game.settings.set(MODULE_ID, "demiplaneToken", "old");
      core.checkToken.mockResolvedValueOnce(REJECTED).mockResolvedValueOnce(OK);
      input.mockResolvedValue({ token: "new" });

      expect(await ensureWorkingToken()).toBe("new");
      expect(input.mock.calls[0]![0].content).toContain("didn&#39;t accept that token");
    });

    it.each(["unreachable", "error"])("never asks or discards the token when the check is %s", async (status) => {
      await globalThis.game.settings.set(MODULE_ID, "demiplaneToken", "stored");
      core.checkToken.mockResolvedValue({ status, message: "Couldn't reach Demiplane." });

      expect(await ensureWorkingToken()).toBe("");
      expect(input).not.toHaveBeenCalled();
      expect(globalThis.game.settings.get(MODULE_ID, "demiplaneToken")).toBe("stored");
      expect(globalThis.ui.notifications.error).toHaveBeenCalledWith("Couldn't reach Demiplane.");
    });
  });

  describe("requestToken", () => {
    it("saves only a token that passed, normalized", async () => {
      core.checkToken.mockResolvedValueOnce(REJECTED).mockResolvedValueOnce(OK);
      input.mockResolvedValueOnce({ token: "bad" }).mockResolvedValueOnce({ token: "Bearer good" });

      expect(await requestToken("Why")).toBe("good");
      expect(globalThis.game.settings.set).toHaveBeenCalledTimes(1);
      expect(globalThis.game.settings.get(MODULE_ID, "demiplaneToken")).toBe("good");
      // The second round explains what went wrong with the first paste.
      expect(input.mock.calls[1]![0].content).toContain("accept that token");
    });

    it("changes nothing when the user closes the dialog", async () => {
      input.mockResolvedValue(null);

      expect(await requestToken("Why")).toBe("");
      expect(core.checkToken).not.toHaveBeenCalled();
      expect(globalThis.game.settings.set).not.toHaveBeenCalled();
    });
  });

  it("builds a prompt with the reason, the steps and a password box", () => {
    const html = buildTokenPromptContent("<b>why</b>");

    expect(html).toContain("&lt;b&gt;why&lt;/b&gt;");
    expect(html).toContain(TOKEN_EXTENSION_URL);
    expect(html).toContain('type="password"');
    expect(html).toContain('name="token"');
  });

  it("shows the steps on their own", async () => {
    await showTokenHelp();

    expect(prompt.mock.calls[0]![0].content).toContain("Access Token Grabber");
  });
});
