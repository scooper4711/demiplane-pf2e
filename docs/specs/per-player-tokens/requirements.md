# Per-player Demiplane tokens — requirements

## Background

As of November 2026, Demiplane only returns a character from its GraphQL API
to the account that owns it. A GM's token can no longer read or push a
player's character, even when that character is in the GM's Demiplane
campaign. A single shared token therefore can't sync a whole party.

## Requirements

1. **Personal token only.** Every Foundry user (players and GMs) enters their
   own Demiplane token in **Settings > Module Settings > Demiplane PF2e Sync**.
   There is no shared GM token.
2. **Privacy.** A user's token is never stored anywhere other users' clients
   receive. It is kept only in the browser it was entered in, so a user who
   plays from several browsers enters it in each.
3. **One credential source.** Import, push, conflict checks, and journal sync
   all use the token stored in the current browser.
4. **Validation.** Every user can validate the token they are entering, with
   the "Validate token" button and the "How to get your token" link.
5. **Owner pushes first.** When several clients are connected, the push for an
   actor is made by an active non-GM user who owns that actor in Foundry,
   ahead of GMs and assistant GMs. GMs, then assistant GMs, push only when no
   owning player is connected. Ties are broken alphabetically by user name.
6. **Upgrade.** A shared token stored by an earlier version is removed from the
   world the first time a GM's client starts. If that GM's browser has no
   token yet, the old value is kept there, and the GM is told that each player
   now enters their own token.
7. **Clear errors.** Missing, expired, and rejected token messages tell users
   to update their own token and say where to enter it.
