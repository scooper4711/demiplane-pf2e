import {
  DEFAULT_WRITE_LEVEL,
  WRITE_LEVEL_DESCRIPTIONS,
  WRITE_LEVEL_LABELS,
  isWriteLevel,
  type WriteLevel,
} from "../sync/index.js";
import { escapeHtml } from "./html.js";

/**
 * The "Write to Demiplane" dropdown with a hint describing the selected level.
 * Shared by the link prompts (Connect, Import), where it is a named form field,
 * and the Demiplane window, where a change is saved at once.
 */

/** The `name` of the dropdown, so a submitted form carries `writeLevel`. */
export const WRITE_LEVEL_FIELD = "writeLevel";

const SELECT_CLASS = "demiplane-write-level";
const HINT_CLASS = "demiplane-write-level-hint";

/** The labeled dropdown and its hint, with `selected` preselected. */
export function buildWriteLevelField(selected: WriteLevel = DEFAULT_WRITE_LEVEL): string {
  const options = Object.entries(WRITE_LEVEL_LABELS)
    .map(([level, label]) => {
      const mark = level === selected ? " selected" : "";
      return `<option value="${level}"${mark}>${escapeHtml(label)}</option>`;
    })
    .join("");
  return `
    <div class="form-group">
      <label for="demiplane-write-level">Write to Demiplane</label>
      <select id="demiplane-write-level" class="${SELECT_CLASS}" name="${WRITE_LEVEL_FIELD}">${options}</select>
    </div>
    <p class="hint ${HINT_CLASS}">${describeLevel(selected)}</p>`;
}

/** Reads a submitted level, falling back to the safe default for anything else. */
export function toWriteLevel(value: unknown): WriteLevel {
  return isWriteLevel(value) ? value : DEFAULT_WRITE_LEVEL;
}

/**
 * Keeps the hint in step with the dropdown and reports each new level. DialogV2
 * content is static HTML, so this is wired from the dialog's render callback.
 */
export function attachWriteLevelHint(root: HTMLElement, onChange?: (level: WriteLevel) => void): void {
  const select = root.querySelector<HTMLSelectElement>(`.${SELECT_CLASS}`);
  const hint = root.querySelector<HTMLElement>(`.${HINT_CLASS}`);
  if (!select) return;
  select.addEventListener("change", () => {
    const level = toWriteLevel(select.value);
    if (hint) hint.innerHTML = describeLevel(level);
    onChange?.(level);
  });
}

/** Puts the dropdown and its hint back to `level`, e.g. after a failed save. */
export function showWriteLevel(root: HTMLElement, level: WriteLevel): void {
  const select = root.querySelector<HTMLSelectElement>(`.${SELECT_CLASS}`);
  const hint = root.querySelector<HTMLElement>(`.${HINT_CLASS}`);
  if (select) select.value = level;
  if (hint) hint.innerHTML = describeLevel(level);
}

/** The level's description as HTML, its line breaks kept. */
function describeLevel(level: WriteLevel): string {
  return escapeHtml(WRITE_LEVEL_DESCRIPTIONS[level]).replaceAll("\n", "<br>");
}
