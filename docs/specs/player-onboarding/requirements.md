# Player onboarding and safe import — requirements

## Background

Demiplane only serves a character to the account that owns it, so every
player enters their own Demiplane token (see `../per-player-tokens/`). Players
are often far less technical than their GM, so connecting a character and
getting a token must be guided inside Foundry, in plain language.

## Requirements

1. **Read before delete.** An import or update changes nothing on the actor
   until the token has been accepted by Demiplane and the character has been
   read successfully. If either fails, the user is told that nothing on the
   character was changed, and the actor keeps its items, flags and previous
   sync findings.
2. **Connect to Demiplane.** A player-character actor that isn't linked to
   Demiplane offers **Connect to Demiplane** in its context menu to every user
   with Owner permission on it. The user pastes the character's Demiplane
   address (or its ID).
3. **Replace on connect.** If the actor already has items, the user is shown
   what will be deleted and must confirm that everything on the actor,
   including inventory, is replaced. Cancel changes nothing.
4. **Token prompt.** Connect, Update from Demiplane and the sidebar import ask
   for a token when there is none, or when Demiplane rejects or has expired
   the stored one. The prompt checks the pasted token before saving it.
   A network failure is reported as such and never discards a stored token.
5. **Help in Foundry.** The token prompt and the module settings show the same
   short, step-by-step instructions for getting a token, written for
   non-technical players, with exactly one method.
6. **Clear ownership errors.** A character the token's account doesn't own is
   reported as belonging to a different Demiplane account.
7. **Pathfinder only.** A character from another Demiplane game is refused
   after it is read and before anything on the actor changes, even when only
   its bare ID was pasted.
8. **Disconnect.** A linked actor offers **Disconnect from Demiplane** to GMs
   and its owners. After a confirmation (Cancel is the default) the actor
   keeps all its items but is no longer linked: no pushes, queued or later,
   and no imports. Connecting it again is an ordinary Connect, with its
   warning that everything on the actor will be replaced.
