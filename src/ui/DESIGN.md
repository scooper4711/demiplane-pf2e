# `ui` package

Presentation and wiring only: dialogs, buttons, icons, settings, and the
public module API. May depend on any package via its barrel; no package
may depend on `ui` (there is no corresponding allow-rule — nothing outside
`module.ts` imports it). The composition root `src/module.ts` is the sole
importer. See [DESIGN §24](../../../docs/DESIGN.md#24-module-entrypoint-decomposition).

## Responsibility

Render every user-facing surface of the module and translate user gestures
into `flows/` calls. This package owns no sync state and makes no sync
decisions — it reads `sync/` (link state, issues, write level) and calls
the `ImportCharacterFn` / `ExportCharacterFn` functions handed in at
registration time.

## Public surface

`index.ts` is authoritative (9 names) — one registration entry point per
surface, all taking their flow collaborators as parameters:

| From                       | Role                                                                       | Names                                                                                                   |
| -------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `settings.ts`              | Module settings + settings-dialog UX                                       | `registerSettings`                                                                                      |
| `module-api.ts`            | External `game.modules` API with guard notifications                       | `registerModuleApi`                                                                                     |
| `demiplane-info-button.ts` | Sheet header button + full sync dialog                                     | `registerDemiplaneInfoButton`                                                                           |
| `character-link-input.ts`  | Pure UUID/URL parser (no Foundry deps)                                     | — (consumed inside this package only)                                                                   |
| `directory-import.ts`      | Sidebar import flow (prompt, dedupe, create+link+import)                   | `canImportCharacters`, `onImportButtonClick`                                                            |
| `directory-icon.ts`        | Actors-sidebar badge + click-through                                       | `registerDirectoryIcon`                                                                                 |
| `actor-context-menu.ts`    | "Update from" / "Connect to" / "Disconnect from Demiplane" context entries | `buildUpdateFromDemiplaneOption`, `buildConnectToDemiplaneOption`, `buildDisconnectFromDemiplaneOption` |
| `connect-flow.ts`          | Connect an unlinked PC: link + write level, token, preview, confirm        | — (consumed inside this package only)                                                                   |
| `token-dialog.ts`          | Token prompt, `ensureWorkingToken`, help dialog                            | — (consumed inside this package only)                                                                   |
| `token-help.ts`            | The one set of in-Foundry token instructions                               | — (consumed inside this package only)                                                                   |
| `character-preview.ts`     | Read a character's name/level before writing anything                      | — (consumed inside this package only)                                                                   |
| `html.ts`                  | `escapeHtml` for dialog markup                                             | — (consumed inside this package only)                                                                   |
| `write-level-field.ts`     | Write-level dropdown + live hint for the link prompts and Demiplane window | — (consumed inside this package only)                                                                   |
| `write-level-window.ts`    | Saves the Demiplane window's level picks in order; keeps Push in step      | — (consumed inside this package only)                                                                   |
| `pre-release-warning.ts`   | Pre-release warning at start-up and when a character starts writing        | `isPreReleaseVersion`, `warnAtStartup`                                                                  |
| `titlebar-dot.ts`          | Error indicator class on sheet titlebars                                   | `registerTitlebarDot`                                                                                   |

## How it works

- `module.ts` constructs the singletons (`DemiplaneClient`,
  `ImportOrchestrator`, `ExportManager`, `HookManager`), binds them into
  `importFn`/`exportFn` closures evaluated at call time (registration
  happens before `ready` assigns the singletons), and passes those into
  each `register*` function. UI modules never read module globals.
- Dialogs that need data (`demiplane-info-button`) read the `sync/` issue
  store and the `mapping/` store; they never write sync state except
  through acknowledgement actions and `flows/` calls.
- Entry points that read Demiplane on the user's behalf (Connect, Update,
  sidebar import) call `ensureWorkingToken()` first: it checks the stored
  token live and opens the token prompt only when the token is missing,
  expired or rejected. A network failure is reported and never discards
  the stored token. Background pushes never open a dialog.
- While an actor is sync-paused, entry points go inactive with reasons
  (greyed menu option, disabled dialog buttons) rather than merely
  refusing — see DESIGN §16.

## Constraints

- Leaf package: anything here that another package needs is a misplaced
  responsibility — move the logic down, keep the rendering here.
- Flow function types (`ImportCharacterFn`/`ExportCharacterFn`) are
  imported from `flows/`; no surface redeclares them.

## Interactions

`module.ts` fans out to one registration per surface; surfaces read
`sync/` + `mapping/` and invoke injected `flows/` functions:

```mermaid
graph TD
    subgraph "ui/"
        SET["settings"]
        API["module-api"]
        INFO["demiplane-info-button"]
        CONN["connect-flow"]
        TOK["token-dialog"]
        DIMP["directory-import"]
        DICO["directory-icon"]
        CTX["actor-context-menu"]
        DOT["titlebar-dot"]
    end
    MOD["module.ts"]
    FLOWS["flows/<br/>injected flow functions"]
    SYNC["sync/<br/>link + issues + gates"]
    MAPP["mapping/<br/>store + editor"]
    MOD --> SET
    MOD --> API
    MOD --> INFO
    MOD --> DIMP
    MOD --> DICO
    MOD --> CTX
    MOD --> DOT
    CTX --> FLOWS
    DIMP --> FLOWS
    API --> FLOWS
    CTX --> CONN
    CONN --> TOK
    CONN --> SYNC
    DIMP --> TOK
    INFO --> TOK
    SET --> TOK
    DIMP --> SYNC
    INFO --> SYNC
    DICO --> SYNC
    DOT --> SYNC
    CTX --> SYNC
    SET --> SYNC
    INFO --> MAPP
    SET --> MAPP
    DICO --> INFO
```
