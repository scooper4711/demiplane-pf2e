# Per-character write level — requirements

## Background

The write level (Read-only, Story mode, Session mode, Full sync) decides how much
of a linked character the module writes back to Demiplane. It used to be one
world setting that only the GM could change, so every character in the world
synced the same way. Players differ: one plays Pathfinder Society and wants
Read-only, another wants their hit points and spell slots kept in step with
Demiplane. The level belongs to the character.

## Requirements

1. **Per character.** Each linked actor has its own write level. Every write to
   Demiplane for that actor (automatic pushes, Push to Demiplane, the module
   API's `exportNow`, conflict recovery) obeys that actor's level and no other.
2. **Chosen when linking.** The dialog that asks for the Demiplane address or
   ID, both Connect to Demiplane and the sidebar's Import Demiplane Character,
   also asks for the write level, with Read-only preselected and a hint that
   describes the selected level. The import that follows already uses it.
   An actor without a level (an older link) is Read-only.
3. **Changed in the Demiplane window.** The Demiplane window of a linked actor
   shows a write-level dropdown to the GM and to the actor's owners, the same
   people who can open the window. A change is saved at once, with no extra
   button. The hint under the dropdown describes the selected level, and
   Push to Demiplane becomes available or unavailable to match.
4. **No world setting.** The world setting "Write to Demiplane" no longer
   appears in the module settings.
5. **Upgrade keeps behavior.** When a world that had a level above Read-only
   is first loaded by a GM after the upgrade, every linked actor without a
   level of its own gets the old world level, the GM is told once what
   happened, and the world setting goes back to Read-only so this happens
   only once.
6. **Disconnect forgets it.** Disconnecting an actor clears its write level,
   so connecting it again starts at Read-only like any new connection.
7. **Import respects it.** Skipping quantity-0 items (the Session-mode soft
   delete) depends on the imported actor's level.
8. **Pre-release warning.** On a pre-release build, the warning is shown at
   start-up when any linked actor the user owns writes to Demiplane, and when
   the user links a character at, or raises one from Read-only to, a level
   that writes.
9. **Read-only push message.** Push to Demiplane on a Read-only character
   explains that the write level is set in that character's Demiplane window.
