# `sync` package

Sync coordination primitives: link integrity, write gating, pause tokens,
writer election, the per-actor issue store, and edge notices. Depends only
on `core` (enforced by the `sync-depends-inward` rule). Cross-direction
orchestration lives one layer up in `flows/`.

## Responsibility

Answer every "may I sync this actor right now?" question from one place:
is the actor linked, is anyone else syncing it, is this client the elected
writer, does this character's write level permit this write, and what is
currently wrong with it. See [DESIGN §16](../../../docs/DESIGN.md#16-cross-client-sync-pause)
and [§26](../../../docs/DESIGN.md#26-overlap-safe-sync-tokens).

## Public surface

`index.ts` is authoritative (48 names). Consume this package only through
the barrel.

| From                       | Role                                                                                                                                                 | Names                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `actor-link.ts`            | `characterId` flag reads + duplicate-link repair                                                                                                     | `findActorLinkedTo`, `reconcileDuplicateLink`                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `sync-pause.ts`            | Per-character sync-token array on the actor flag                                                                                                     | `beginSyncPause`, `endSyncPause`, `clearSyncPause`, `isSyncActive`, `isRemoteSyncActive`                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `sync-election.ts`         | Deterministic single-writer election (pure)                                                                                                          | `isClientElectedWriter`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `write-level.ts`           | Per-character cumulative `read-only`/`story`/`session`/`full` tiers (the `writeLevel` actor flag) + per-capability predicates, each taking the actor | `WRITE_LEVEL_FLAG`, `WRITE_LEVEL_SETTING` (retired), `DEFAULT_WRITE_LEVEL`, `WRITE_LEVEL_LABELS`, `WRITE_LEVEL_DESCRIPTIONS`, `getWriteLevel`, `setWriteLevel`, `isWriteLevel`, `levelWrites`, `canWrite*` (biography, languages, organizedPlayId, campaignNotes, hitPoints, heroPoints, focusPoints, currency, spellSlots, inventory quantity/equipped/container, soft/hard delete), `canWriteSessionState`, `isWritingEnabled`, `shouldSkipZeroQuantityItems` (+ `WriteLevel`, `WriteCapability`, `CAPABILITY_MIN_LEVEL`) |
| `write-level-migration.ts` | One-time move of the retired world level onto linked characters (first active GM)                                                                    | `migrateWorldWriteLevel`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `sync-issues.ts`           | Actor-flag diagnostics store + change event                                                                                                          | `ISSUES_CHANGED_EVENT`, getters/setters for import/export issues, `getUnmappedSlugs`/`setUnmappedSlugs`, `getUnresolvedChoices`/`setUnresolvedChoices`, `getChoiceOverrides`/`setChoiceOverride`/`removeChoiceOverride`, `acknowledgeIssues`, conflict-notified flags, `shouldShowIndicator`                                                                                                                                                                                                                                |
| `sync-notice.ts`           | Hold-off / all-clear toasts for eligible non-writers                                                                                                 | `registerSyncNotice`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

## How it works

- **Pause** (`sync-pause.ts`): `beginSyncPause` mints a token, appends it
  to the actor's `syncActiveTokens` flag (replicated to all clients), and
  returns it; `endSyncPause` removes exactly that token. The array (not a
  boolean) lets concurrent syncs unload independently; `isSyncActive` gates
  hook queueing everywhere, `isRemoteSyncActive` gates pushes from other
  clients only.
- **Election** (`sync-election.ts`): owning player > GM > assistant GM,
  name tiebreak — pure and dependency-free, shared by push and notices.
  The owner goes first because each user holds their own Demiplane token
  and Demiplane only serves a character to the account that owns it.
- **Issues** (`sync-issues.ts`): the data behind the directory badge, the
  titlebar dot, the info dialog, and the mapping editor. Unmapped slugs,
  unresolved choices, and choice overrides are replaced wholesale each
  import; acknowledgement and conflict-notified flags are sticky.
- **Write gating** (`write-level.ts`): each capability declares its minimum
  tier; hooks, flows, export, and import-skip all ask `canWrite*` instead
  of reading the setting.

## Constraints

- Depends only on `core`. Anything needing `import/`, `export/`, or `ui/`
  belongs in `flows/` or `ui/`, not here.
- `sync-election.ts` stays pure (no Foundry I/O) so election logic is
  unit-testable without mocks.

## Interactions

Coordination primitives with their consumers — `flows/` and `export/`
drive syncs, `ui/` surfaces state, `import/equipment` asks the write gate:

```mermaid
graph TD
    subgraph "sync/"
        PAUSE["sync-pause<br/>token array"]
        ELECT["sync-election<br/>writer election"]
        WRITE["write-level<br/>capability gates"]
        ISSUES["sync-issues<br/>diagnostics store"]
        LINK["actor-link<br/>link integrity"]
        NOTICE["sync-notice<br/>edge toasts"]
    end
    MOD["module.ts"]
    FLOWS["flows/"]
    EXPORT["export/"]
    UI["ui/"]
    EQUIP["import/equipment"]
    MOD --> NOTICE
    FLOWS --> PAUSE
    FLOWS --> WRITE
    FLOWS --> ISSUES
    EXPORT --> PAUSE
    EXPORT --> ELECT
    EXPORT --> WRITE
    EXPORT --> ISSUES
    UI --> ISSUES
    UI --> PAUSE
    UI --> WRITE
    UI --> LINK
    EQUIP --> WRITE
    NOTICE --> PAUSE
    NOTICE --> ELECT
```
