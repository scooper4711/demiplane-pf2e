# Player onboarding and safe import — design

## Read before delete

`ImportOrchestrator.importCharacter` validates the token
(`client.validateToken()`), reads the character, and treats an empty engine
list as a failed read. On any failure it returns a summary with
`aborted: true` before its first actor write.

Callers that need to clear the actor pass `beforeWrite`, which the
orchestrator awaits after a successful read and before its first write. The
sync flow (`flows/sync-flows.ts`) supplies the wipe through it, so the order
validate → read → delete → create is structural, not a convention:

- `wipe: "imported"` (Update from Demiplane, conflict re-import, module API)
  deletes items carrying the module flag. A failed delete is logged and the
  import continues.
- `wipe: "all"` (Connect to Demiplane) deletes every item. A failed delete
  stops the import, so it never merges onto the old character.

Import issues, unmapped items and unresolved choices are reset only when the
import succeeds. An aborted import records its error and shows "Nothing on the
character was changed".

## Token check and prompt

`core/token-check.ts` `checkToken()` validates a token with a throwaway
`DemiplaneClient` and returns a status with one plain sentence:
`ok`, `missing`, `expired`, `rejected` (HTTP 401/403 or a JWT error),
`unreachable` (no answer, or another HTTP status) or `error` (any other
GraphQL error, shown verbatim).

- Before asking Demiplane, `cleanToken()` strips `Bearer ` and any whitespace
  a copy picked up, and a value that isn't three base64url parts is
  `rejected` on the spot. Otherwise fetch would fail on the header before
  sending, and the TypeError would read as a network problem.
- Hasura words every unusable token "Could not verify JWT: …". Only one that
  says it expired is `expired`; the rest are `rejected`.
- An HTTP error other than 401/403 (429, 5xx) says Demiplane isn't answering,
  not that the user's connection is down.

`ui/token-dialog.ts`:

- `ensureWorkingToken()` checks the stored token. `ok` returns it;
  `unreachable`/`error` toast and stop without touching the stored token;
  anything else opens the prompt.
- `requestToken(reason)` shows the reason, the instructions from
  `ui/token-help.ts` and a password box, and loops until a pasted token
  passes `checkToken` (then saves it to the client setting) or the user
  closes the dialog.
- `showTokenHelp()` shows the instructions alone; the settings link uses it.

Connect, Update from Demiplane and the sidebar import call
`ensureWorkingToken()`. Background pushes and conflict re-imports don't, so
they never open a dialog during play.

## Connect to Demiplane

`ui/actor-context-menu.ts` adds the entry; `ui/connect-flow.ts` runs it:

1. Ask for the address and parse it with `parseCharacterLinkInput` (bare ID
   or a Demiplane address in any pasted form; other sites and other games
   are refused). A bad paste reopens the dialog with the reason.
2. Refuse if another actor holds that character.
3. `ensureWorkingToken()`.
4. `previewCharacter()` reads the name and level with a throwaway client.
   "Character not found" becomes "Demiplane didn't find this character for
   your account".
5. Confirm. An actor with items gets a warning that everything is deleted,
   listing the first items by name. Cancel is the default button.
6. Re-check ownership and duplicates, set the `characterId` flag, and
   import with `wipe: "all"`. An `aborted` import removes the flag again.
   If the import throws, the flag is removed only when the actor holds
   exactly its original items (none deleted, none added); otherwise it stays
   so Update from Demiplane can finish. Removing the flag also clears the
   failed attempt's import issues.

The sync pause's release finds its token by value, not through the actor's
`characterId` flag, so a Connect that removed the flag still clears its mark.

Both `previewCharacter()` and the orchestrator's read refuse a character
whose engine cache names another game and no `pathfinder2e` source, so
another game's character is caught before anything is replaced. One with
only the game-neutral `common`/`shared` sources, or none, still imports:
a new or older-format PF2e character may lack the PF2e cache.

The sidebar import uses the same parser, token check and preview, and
creates its actor only after the character was read. If the import still
aborts, the placeholder actor is deleted.

## Disconnect from Demiplane

`ui/actor-context-menu.ts` adds the entry for linked actors (GMs and
owners, grayed while a sync runs, like Update). After a confirmation it
calls `flows/disconnect-flow.ts` `disconnectLinkedCharacter()`, which:

1. Drops every change queued for the character (`ExportManager.discardPending`),
   so a debounce can't push an edit after the link is gone.
2. Removes the actor's link flags: the sync baseline, sync marks, issue
   lists and choice picks first, `characterId` last. Item flags stay.

The actor is then an ordinary unlinked actor, so Connect to Demiplane shows
for it and warns that its items will be replaced.

## Imports run by players

The mapping tables are world settings, which only a GM may change. When a
player's import resolves an item through the compendium, it uses the match
but doesn't record it as a mapping (`recordResolvedMapping` checks
`SETTINGS_MODIFY`). A failed recording is logged and never stops an import.
