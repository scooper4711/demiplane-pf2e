/**
 * Cross-client single-writer election for pushing changes to Demiplane.
 *
 * When several clients are connected, every client receives the same actor
 * updates and would each attempt to push — duplicating writes. Instead we elect
 * exactly one writer deterministically from the set of connected, eligible users
 * so all clients agree on who pushes:
 *
 *   1. Non-GM users with OWNER permission on the actor — highest priority
 *   2. Game Masters        (role GAMEMASTER)
 *   3. Assistant GMs       (role ASSISTANT)  — lowest
 *
 * The owning player comes first because each user holds their own Demiplane
 * token, and Demiplane only serves a character to the account that owns it:
 * the owner's browser is the one whose token can read and write the character.
 * GMs push only when no owning player is connected (e.g. GM-owned characters).
 *
 * Ties within a tier are broken alphabetically by user name.
 *
 * IMPORTANT: `User#isGM` is `true` for BOTH GMs and Assistant GMs in this
 * Foundry version, so `role` must be inspected directly to keep the two tiers
 * distinct (confirmed via the live "Assistant GM" test user: role 3, isGM true).
 */
export function isClientElectedWriter(actor: Actor): boolean {
  // No `game` context (e.g. headless tests) — behave as the sole writer so the
  // prior single-client push behavior is preserved.
  if (typeof game === "undefined" || !game.user || !game.users) return true;

  const me = game.user;
  const eligible = game.users.filter((u) => u.active && isEligibleWriter(u, actor));
  if (eligible.length === 0) return false;

  eligible.sort((a, b) => writerTier(a) - writerTier(b) || a.name.localeCompare(b.name));
  const elected = eligible[0];
  if (!elected) return false;
  return elected.id === me.id;
}

/**
 * Whether a user is eligible to be the writer for an actor: any Game Master or
 * Assistant GM, or a user with OWNER permission on the actor. This is the set
 * the election chooses from — and, by the same definition, the set that should
 * be told when a sync happens (the elected one already learns via the sync-flow
 * notifications; the rest find out through the sync notice). Exported so those
 * two features share one definition rather than re-deriving the rule.
 */
export function isEligibleWriter(user: User, actor: Actor): boolean {
  if (user.role === CONST.USER_ROLES.GAMEMASTER) return true;
  if (user.role === CONST.USER_ROLES.ASSISTANT) return true;
  return actor.testUserPermission(user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER);
}

/**
 * Election tier (lower wins). Every user passed here is already eligible, so a
 * user who is neither a GM nor an assistant GM is an owner of the actor.
 */
function writerTier(user: User): number {
  if (user.role === CONST.USER_ROLES.GAMEMASTER) return 1;
  if (user.role === CONST.USER_ROLES.ASSISTANT) return 2;
  return 0;
}
