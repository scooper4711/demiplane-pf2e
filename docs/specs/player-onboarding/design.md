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
