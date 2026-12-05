# Per-character write level — design

## Storage

The level is the actor flag `flags.demiplane-pf2e.writeLevel`, beside the
other link flags (`characterId`, `lastUpdated`, …). An actor flag replicates to
every client, so the elected writer and every other client read the same
level. Owners may set flags on their own actors, so a player needs no GM
round trip.

`sync/write-level.ts` stays the single place that maps capabilities to levels.
Every predicate now takes the actor:

- `getWriteLevel(actor)` reads the flag and falls back to `read-only` for a
  missing or unknown value.
- `setWriteLevel(actor, level)` validates the level and writes the flag.
- `canWrite(actor, capability)` and the `canWrite*(actor)` wrappers,
  `isWritingEnabled(actor)`, `canWriteSessionState(actor)` and
  `shouldSkipZeroQuantityItems(actor)` all read that actor's level.

Callers already hold the actor they are about to write, so threading it
through is mechanical. `POINT_FIELD_WRITERS` in `hook-manager.ts` takes
`(actor) => boolean` predicates. The equipment importer computes
`skipZeroQuantity` once per import from the actor and carries it in its build
context.

## Demiplane window

`showDemiplaneInfoDialog` adds a "Write to Demiplane" section with a
`<select class="demiplane-write-level">` (labels from `WRITE_LEVEL_LABELS`)
and a hint from `WRITE_LEVEL_DESCRIPTIONS`. The window is already limited to
GMs and owners, so the dropdown needs no extra permission check.

On change, the render callback:

1. calls `setWriteLevel(actor, value)`,
2. rewrites the hint for the new value,
3. enables or disables the Push button (`[data-action="push"]`) and its
   tooltip, since DialogV2 buttons are static after render,
4. shows the pre-release warning when the level went from Read-only to a
   writing level on a pre-release build.

## Choosing the level when linking

`ui/write-level-field.ts` holds the shared markup and behavior:

- `buildWriteLevelField(selected)` renders the labeled `<select name="writeLevel">`
  and its hint. The Demiplane window and both link prompts use it.
- `attachWriteLevelHint(root, onChange?)` keeps the hint in step with the
  selection and calls `onChange` with each new level.

`DialogV2.input` returns every named field, so the Connect and Import prompts
get `writeLevel` back with the address. The flow writes `characterId` and
`writeLevel` together before the import starts, so the import's zero-quantity
rule already sees the chosen level. Connect's retry loop keeps the chosen
level when it asks again after an address that didn't parse. Connect's undo
(an import that stopped before changing anything) removes both flags.

`ui/pre-release-warning.ts` now owns `isPreReleaseVersion` and the warning,
so `module.ts`, the window and both prompts share one copy.

## Retiring the world setting

`syncWriteLevel` stays registered with `config: false`, so the old value is
still readable but is hidden from the settings window. The live-hint code for
it in `ui/settings.ts` goes away.

`migrateWorldWriteLevel()` runs on `ready` for the active GM only:

1. Read the world setting. Read-only or invalid: nothing to do.
2. Stamp that level on every linked actor (`characterId` set) that has no
   `writeLevel` flag yet.
3. Reset the world setting to `read-only`, so later loads skip it. Actors
   already stamped are skipped, so a failure partway is safe to re-run.
4. Tell the GM how many characters got the old level.

The `updateSetting` hook that re-showed the pre-release warning for the world
setting is removed; the dialog handles that now.

## Disconnect

`writeLevel` joins `LINK_FLAGS` in `flows/disconnect-flow.ts`, so a
disconnected actor keeps its items but loses its level.

## Start-up warning

`module.ts` shows the pre-release warning when any linked actor the current
user owns (GM: any linked actor) has `isWritingEnabled(actor)`.

## Copies keep their level

A character imported as JSON, duplicated or restored from a backup keeps its
`writeLevel` flag, by design: a level someone chose and saved to disk should
come back when it is read in again. `reconcileDuplicateLink` strips only
`characterId` from a duplicate, so an unlinked copy keeps a level that does
nothing until it is linked, and Connect then overwrites it. An arriving
character with a level that writes does not raise the pre-release warning; the
warning covers changes made in this module's dialogs. `actor-link.test.ts`
pins this.

## Saving from the window

The window's dropdown saves through a queue, one save after another, so quick
changes can't race. Push and the pre-release warning follow a level only after
its save lands; a failed save puts the dropdown and hint back to the saved
level and shows an error. `ui/write-level-window.ts` holds this wiring.
