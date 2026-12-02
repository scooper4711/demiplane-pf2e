import { describe, it, expect } from "vitest";
import { isPathfinderCharacter } from "../../src/core/config.js";

describe("isPathfinderCharacter", () => {
  it.each([
    { name: "a PF2e character", cache: { common: [], shared: [], "pathfinder2e-v2": [] }, expected: true },
    { name: "an older PF2e format", cache: { common: [], pathfinder2e: [] }, expected: true },
    { name: "a brand-new character with no game cache yet", cache: { common: [], shared: [] }, expected: true },
    { name: "an empty cache", cache: {}, expected: true },
    { name: "a missing cache", cache: undefined, expected: true },
    { name: "another game's character", cache: { common: [], shared: [], "daggerheart-v1": [] }, expected: false },
  ])("$name: $expected", ({ cache, expected }) => {
    expect(isPathfinderCharacter(cache)).toBe(expected);
  });
});
