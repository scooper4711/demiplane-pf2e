import { describe, it, expect } from "vitest";
import { parseCharacterLinkInput } from "../../src/ui/character-link-input.js";

const UUID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const SHEET = "https://app.demiplane.com/nexus/pathfinder2e/character-sheet";

describe("parseCharacterLinkInput", () => {
  it.each([
    ["a bare UUID", UUID],
    ["uppercase UUID", UUID.toUpperCase()],
    ["a full Demiplane URL", `${SHEET}/${UUID}`],
    ["a URL with a trailing slash", `${SHEET}/${UUID}/`],
    ["a URL with a query and fragment", `${SHEET}/${UUID}?tab=feats#top`],
    ["a URL with a sub-page after the UUID", `${SHEET}/${UUID}/inventory`],
    ["a URL without the scheme", `app.demiplane.com/nexus/pathfinder2e/character-sheet/${UUID}`],
    ["whitespace-padded input", `  ${UUID}  `],
  ])("accepts %s", (_label, input) => {
    expect(parseCharacterLinkInput(input)).toEqual({ valid: true, uuid: UUID });
  });

  it.each([
    ["empty input", "", "Paste the address"],
    ["whitespace-only input", "   ", "Paste the address"],
    ["invalid UUID format", "not-a-uuid", "doesn't look like a link"],
    ["UUID with wrong segment lengths", "a1b2c3d4-e5f6-7890-abcd-ef12345678", "doesn't look like a link"],
    ["a URL with wrong domain", `https://wrong.com/nexus/pathfinder2e/character-sheet/${UUID}`, "doesn't look"],
    ["a look-alike domain", `https://demiplane.com.evil.example/nexus/pathfinder2e/character-sheet/${UUID}`, "doesn't"],
    ["text around a UUID", `my character is ${UUID}`, "doesn't look like a link"],
    ["a character from another game", `https://app.demiplane.com/nexus/dnd5e/character-sheet/${UUID}`, "dnd5e"],
  ])("rejects %s", (_label, input, message) => {
    const result = parseCharacterLinkInput(input);
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain(message);
  });

  it("tells the user what a good address starts with", () => {
    const result = parseCharacterLinkInput("garbage");
    expect(result.valid ? "" : result.error).toContain(`${SHEET}/`);
  });
});
