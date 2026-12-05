import { describe, it, expect, vi } from "vitest";
import {
  WRITE_LEVEL_FIELD,
  attachWriteLevelHint,
  buildWriteLevelField,
  showWriteLevel,
  toWriteLevel,
} from "../../src/ui/write-level-field.js";
import { WRITE_LEVEL_DESCRIPTIONS } from "../../src/sync/write-level.js";

/** A minimal select/hint pair standing in for the rendered dialog (Node has no DOM). */
function fakeRoot(options: { withSelect?: boolean; withHint?: boolean } = {}) {
  const listeners: Array<() => void> = [];
  const select = {
    value: "read-only",
    addEventListener: (_event: string, listener: () => void) => listeners.push(listener),
  };
  const hint = { innerHTML: "" };
  const root = {
    querySelector: (selector: string) => {
      if (selector === ".demiplane-write-level") return options.withSelect === false ? null : select;
      if (selector === ".demiplane-write-level-hint") return options.withHint === false ? null : hint;
      return null;
    },
  } as unknown as HTMLElement;
  const choose = (value: string) => {
    select.value = value;
    for (const listener of listeners) listener();
  };
  return { root, hint, choose, listeners };
}

describe("write-level-field", () => {
  describe("buildWriteLevelField", () => {
    it("names the field writeLevel and lists every level", () => {
      const html = buildWriteLevelField();
      expect(html).toContain(`name="${WRITE_LEVEL_FIELD}"`);
      for (const label of ["Read-only", "Story mode", "Session mode", "Full sync"]) {
        expect(html).toContain(`>${label}</option>`);
      }
    });

    it("preselects Read-only by default", () => {
      expect(buildWriteLevelField()).toContain('<option value="read-only" selected>');
    });

    it("preselects the given level and describes it", () => {
      const html = buildWriteLevelField("story");
      expect(html).toContain('<option value="story" selected>');
      expect(html).not.toContain('<option value="read-only" selected>');
      expect(html).toContain("Biography and appearance");
    });

    it("keeps a multi-line description's line breaks", () => {
      expect(WRITE_LEVEL_DESCRIPTIONS.session).toContain("\n");
      expect(buildWriteLevelField("session")).toContain("<br>");
    });
  });

  describe("toWriteLevel", () => {
    it("keeps a known level", () => {
      expect(toWriteLevel("full")).toBe("full");
    });

    it.each([undefined, "", "garbage", 2])("falls back to Read-only for %s", (value) => {
      expect(toWriteLevel(value)).toBe("read-only");
    });
  });

  describe("attachWriteLevelHint", () => {
    it("rewrites the hint and reports the new level on change", () => {
      const { root, hint, choose } = fakeRoot();
      const onChange = vi.fn();
      attachWriteLevelHint(root, onChange);

      choose("full");

      expect(hint.innerHTML).toBe(WRITE_LEVEL_DESCRIPTIONS.full);
      expect(onChange).toHaveBeenCalledWith("full");
    });

    it("treats an unknown value as Read-only", () => {
      const { root, choose } = fakeRoot();
      const onChange = vi.fn();
      attachWriteLevelHint(root, onChange);

      choose("garbage");

      expect(onChange).toHaveBeenCalledWith("read-only");
    });

    it("works without a change callback", () => {
      const { root, hint, choose } = fakeRoot();
      attachWriteLevelHint(root);

      choose("story");

      expect(hint.innerHTML).toContain("Biography and appearance");
    });

    it("still reports the level when there is no hint", () => {
      const { root, choose } = fakeRoot({ withHint: false });
      const onChange = vi.fn();
      attachWriteLevelHint(root, onChange);

      choose("session");

      expect(onChange).toHaveBeenCalledWith("session");
    });

    it("does nothing when there is no dropdown", () => {
      const { root, listeners } = fakeRoot({ withSelect: false });
      attachWriteLevelHint(root, vi.fn());
      expect(listeners).toHaveLength(0);
    });
  });

  describe("showWriteLevel", () => {
    it("sets the dropdown and its hint to the level", () => {
      const { root, hint } = fakeRoot();
      showWriteLevel(root, "story");
      expect((root.querySelector(".demiplane-write-level") as unknown as { value: string }).value).toBe("story");
      expect(hint.innerHTML).toContain("Biography and appearance");
    });

    it("does nothing without a dropdown or hint", () => {
      const { root } = fakeRoot({ withSelect: false, withHint: false });
      expect(() => showWriteLevel(root, "full")).not.toThrow();
    });
  });
});
