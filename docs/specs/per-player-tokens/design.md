# Per-player Demiplane tokens — design

## Setting

`demiplaneToken` keeps its key but changes from `world` to `client` scope, and
is labeled "Your Demiplane Token" for everyone.

Foundry v14 sends every Setting document, including other users'
`user`-scope settings, to each client in the world data, so neither `world`
nor `user` scope is private. A `client` setting lives in that browser's
localStorage and never leaves it.

## Token resolution

`core/token-source.ts` stays the single place that decides the credential:
`readConfiguredToken()` reads the client setting, and `syncClientToken()`
reconciles the API client just-in-time before each request. A client setting
change fires `clientSettingChanged` (not `updateSetting`), so `module.ts`
re-syncs on that hook.

## Upgrade from the shared token

`removeLegacyWorldToken()` runs on `ready`. For users with `SETTINGS_MODIFY`,
it looks up the old world Setting document
(`game.settings.storage.get("world").getSetting("demiplane-pf2e.demiplaneToken")`),
copies its value into this browser if this browser has no token, and deletes
the document. `module.ts` then shows the GM a one-time notice. Failures are
logged and never block startup.

## Writer election

`sync/sync-election.ts` tiers:

1. Non-GM users with OWNER permission on the actor
2. Game Masters
3. Assistant GMs

The owner's browser holds the token for the Demiplane account that owns the
character. The eligible set (`isEligibleWriter`, also used for the sync
notice audience) is unchanged.

## Settings UI and messages

`ui/settings.ts` shows the token field, validation button, and help link to
every user (previously GM-only). `core/token.ts` exports `NO_TOKEN_MESSAGE`,
used by every entry point that needs a token, and its expired and rejected
messages name the "Your Demiplane Token" setting.

## Integration tests

A client setting can't be seeded into the world, so
`tests/integration/helpers.ts` stores `DEMIPLANE_TOKEN` in each test page's
browser right after joining.
