![GitHub Release](https://img.shields.io/github/v/release/scooper4711/demiplane-pf2e)
![Installs](https://img.shields.io/github/downloads/scooper4711/demiplane-pf2e/module.zip)
![Foundry v14+](https://img.shields.io/badge/Foundry-v14-informational)
![Forge Installs](https://img.shields.io/badge/dynamic/json?label=Forge%20Installs&query=package.installs&suffix=%25&url=https%3A%2F%2Fforge-vtt.com%2Fapi%2Fbazaar%2Fpackage%2Fdemiplane-pf2e&colorB=4aa94a)

![CI](https://img.shields.io/github/actions/workflow/status/scooper4711/demiplane-pf2e/ci.yml?label=CI)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=scooper4711_demiplane-pf2e&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=scooper4711_demiplane-pf2e)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=scooper4711_demiplane-pf2e&metric=coverage)](https://sonarcloud.io/summary/new_code?id=scooper4711_demiplane-pf2e)
[![Maintainability Rating](https://sonarcloud.io/api/project_badges/measure?project=scooper4711_demiplane-pf2e&metric=sqale_rating)](https://sonarcloud.io/summary/new_code?id=scooper4711_demiplane-pf2e)
![License](https://img.shields.io/github/license/scooper4711/demiplane-pf2e)

# Demiplane PF2e Sync for Foundry VTT

_Written with AI assistance. See [below](#regarding-the-use-of-ai) for a statement about the use of AI in this project._

Build your Pathfinder 2e character on [Demiplane Nexus](https://app.demiplane.com), then bring it straight into your Foundry game. No copy-pasting stats, no manual data entry, no "wait, what level did I take Fleet at?"

Level up on Demiplane, click update in Foundry, and you're good to go.

## Demo

https://github.com/user-attachments/assets/dfca47d2-0786-4bfa-8812-0b4a8aea0f58

## Why You Want This

**Players:** You already love Demiplane's character builder. Now you can use it _and_ play on Foundry without rebuilding your character by hand. Import once, and future updates are a single click.

**Pathfinder Society players:** Demiplane already integrates with Roll20. With this module, you can use the same character on both Roll20 and Foundry, always kept in sync through Demiplane. Play with different GMs on different VTTs without maintaining separate character sheets.

**GMs:** Foundry has the best support for Pathfinder of all the VTTs out there. But it lets players by mistake create invalid characters with too many spell slots or similar hard-to-spot errors. Demiplane enforces the rules of character building, and so by using this module you know that the character build is correct. And if you want to augment the character for some homebrew rules? You can absolutely do that, and Demplane PF2e Sync will leave your additions alone while syncing the rest of the character feats and skills.

## What Gets Imported

- Ancestry, heritage, and background
- Class, subclass, and all class features
- Feats (ancestry, class, skill, general, bonus)
- Equipment and weapons
- Attribute boosts and skill proficiencies
- Spells and focus spells
- Rituals and crafting formulas
- Languages
- Biography and appearance

The import builds your character the same way as if you dragged and dropped each item onto the sheet yourself. It doesn't mess with internal structures or take shortcuts, which means you're far less likely to hit weird errors during play that only happen with imported characters.

## Syncing Back to Demiplane

When you change your character in Foundry, the module can keep your Demiplane sheet up to date. How much it writes back is set for each character by its **Write to Demiplane** level. You pick it when you connect or import the character, in the same window where you paste its address, and you can change it at any time in the character's **Demiplane** window (the button at the top of the character sheet). The character's owner and the GM can both change it. Each level includes everything from the levels before it, and the description under the menu changes to tell you what the level you’ve picked will do.

| Level                   | What gets written to Demiplane when you edit in Foundry                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Read-only** (default) | Nothing — Foundry never changes your Demiplane sheet. Good for Pathfinder Society play or when the GM doesn’t have permission to edit your Demiplane character.                                                                                                                                                                                                                                                                                                    |
| **Story mode**          | Biography and appearance, languages, organized play ID, and campaign notes can all be edited in Foundry and written to Demiplane. Inventory and any field ending in “points” (hit points, hero points, focus points) stays only in Foundry.                                                                                                                                                                                                                        |
| **Session mode**        | Everything in Story Mode, plus hit points (current and temp), hero points, focus points, coins, spell slots, and inventory (how many you have, whether it’s worn, held in one or two hands, invested, and which container it’s in).<br>Deleting an item here doesn’t truly delete it — it just sets its amount to 0 on Demiplane. You can get it back later by raising the amount again. At this level, items with an amount of 0 are hidden when you next import. |
| **Full sync**           | The same as Session Mode, but deleting an item actually removes it from Demiplane. You’ll always be asked to confirm first.                                                                                                                                                                                                                                                                                                                                        |

Every character starts at **Read-only**, so the module won’t change anything on Demiplane until someone chooses a higher level for that character. Disconnecting a character resets it to Read-only.

Upgrading from a version where the level was one world setting: the first time a GM loads the world, every linked character gets the level the world had, and the GM is told how many characters were updated.

Deity can come from either the “deity” text field, or from the class definition for e.g. clerics and champions. It is never written to Demiplane at any level — your choice still shows up when you import, but changing it in Foundry won’t change Demiplane. Adding a brand-new item in Foundry (something that didn’t come from Demiplane) isn’t sent to Demiplane either.

**Deleting an item is the most permanent change.** In Session mode it’s reversible (the amount just goes to 0, no pop-up). In Full sync it truly removes the item from Demiplane and you’ll always get a pop-up asking you to confirm — you can choose to keep it on Demiplane and just remove it in Foundry. In Read-only or Story mode, deleting in Foundry only removes it in Foundry. If you delete something you added yourself in Foundry that never came from Demiplane, it never asks and never tries to change Demiplane. A quantity of 0 only means “deleted” at Session mode; at every other level 0 is just a normal amount (useful if you use up a consumable and want to set it back to a few later).

When you edit your character in Foundry, you’ll see the change appear on your Demiplane sheet a few seconds later — you don’t need to press anything else. If you want it to go right away, you can also click **Push to Demiplane** at the top of your character sheet.

Spell use and inventory organization carry over as well — casting a prepared spell, spending a spontaneous spell slot or a focus point, or moving items in and out of backpacks and pouches (even when you’ve renamed or added extra containers) will show up on Demiplane the same way.

> **Do not edit the same character in Demiplane and in Foundry at the same time.** If you import into Foundry and then edit in Demiplane, your next change in Foundry will trigger a full re-import of your character, and you risk losing your Foundry edits.

Still on the roadmap:

- Adding inventory items in Foundry write to Demiplane
- Pets/Familiars/Summons
- Starfinder support

## How It Works

### Connecting Your Character (Players)

Demiplane only shares a character with the account that owns it, so each player connects their own character:

1. Ask your GM for a character in Foundry that you own. A blank one is fine.
2. In the Actors sidebar, right-click your character and choose **Connect to Demiplane**.
3. Open your character on Demiplane, copy the address from the top of the browser, and paste it into Foundry.
4. If Foundry asks for your Demiplane token, follow the steps it shows. They are the same as [Getting the Demiplane Token](#getting-the-demiplane-token) below.
5. Check that the name and level are right, then click **Connect**.

If the Foundry character already has items, **all of them are deleted** and replaced with your Demiplane character, including inventory and anything added by hand. Foundry lists what will be deleted and asks you first.

Nothing on the character changes until Foundry has checked your token and read your character from Demiplane. If something goes wrong before that, your character is left exactly as it was.

### Importing a New Character (GM)

A GM, or anyone allowed to create actors, can also click **Import Demiplane Character** in the Actors sidebar and paste a character's address. This creates a new actor. It only works for characters the GM's own Demiplane account owns; for a player's character, give the player a blank character and let them connect it.

### Updating an Existing Character (Players Can Do This)

Once the actor exists and the player has ownership:

1. Right-click the actor in the sidebar and choose "Update from Demiplane."
2. Or open the actor sheet's **Sync** tab and click **Import from Demiplane**.

That's it. The module fetches the latest version and applies the diff.

### Disconnecting a Character

To stop syncing an actor without losing anything on it, right-click it and choose **Disconnect from Demiplane**. Its items stay as they are, and changes no longer go to or come from Demiplane. To connect it again, use **Connect to Demiplane**: that replaces everything on the actor with the Demiplane character, and Foundry warns you first.

### Mapping Unknown Items (GM Only)

Demiplane and Foundry don't always use the same name for the same thing, and Demiplane sometimes carries content the PF2e compendium lists under a different name. When the importer can't find a match, it skips the item and records it as an unresolved item rather than guessing. The **Demiplane Mapping** screen lets a GM teach the module those matches once, and every future import for every player picks them up automatically.

Players see which of their items had no match: the import's completion message says how many, and the **Demiplane** button on the character sheet lists them. Only a GM can map them. Once the GM has, the player runs **Update from Demiplane** to bring them in.

Open it from **Settings > Game Settings > Demiplane PF2e Sync > Demiplane Mapping** (visible to GMs only). You'll see the unresolved Demiplane names grouped by kind — equipment, feats, spells, ancestry, heritage, background, and class — along with which characters each one affects.

To create a mapping:

1. Click a row's browse action. For equipment, feats, and spells this opens the PF2e Compendium Browser on the matching tab; for ancestry, heritage, background, and class it opens the relevant compendium pack.
2. Find the correct Foundry item.
3. Drag it onto the row. The module remembers the match and the row updates to show the mapped item.

Once mapped, the Demiplane name resolves on its own from then on — no need to remap it per character or per import. Mappings can also be exported and imported across worlds, so a table starting fresh doesn't reteach them.

**Quickly adopt new classes and sourcebooks:** this is the fast path when a new class, ancestry, or sourcebook lands. Rather than waiting for the module to catch up, a GM can map the new Demiplane content onto the corresponding Foundry compendium entries once, and the whole table can import those characters right away.

**Homebrew** You can also use this to create your own homebrew items and map them (Homebrew for Demiplane not yet released).

### Linking a Character

A character is linked to Demiplane by connecting it (players) or importing it (GM), as described above. Either way, the module builds the character from Demiplane from scratch, so it can keep the actor up to date even when you completely rebuild the character on Demiplane.

You can paste either:

- The address of the character's page: `https://app.demiplane.com/nexus/pathfinder2e/character-sheet/...`
- Or just the character ID from that address

## Configuration

In **Settings > Module Settings > Demiplane PF2e Sync**:

- **Your Demiplane Token** — Each player (and the GM) enters their own Demiplane token. Demiplane only lets an account read and update the characters it owns, so a player's character can only be imported and synced with that player's token. The token is stored only in the browser you enter it in, so enter it again on each browser or device you play from.

### Getting the Demiplane Token

Foundry shows these same steps whenever it needs your token, and from the **How to get your token** link in the module settings. Do this on a computer, in Google Chrome:

1. Install [Access Token Grabber](https://chromewebstore.google.com/detail/access-token-grabber/dmdogmnoogmaabbeemfjolaohpimiiif). Click **Add to Chrome**.
2. Open [Demiplane](https://app.demiplane.com) and sign in with the account that owns your character.
3. Open your character sheet on Demiplane. If it was already open, reload the page.
4. Click the puzzle piece at the top right of Chrome, then click **Access Token Grabber**. It copies your token for you and says "The most recent token has been copied to your clipboard".
5. If it doesn't say that, click the copy button next to the line that starts with `Bearer`.
6. Come back to Foundry and paste it into the box. Foundry checks it with Demiplane before saving it.

You can also paste the token into **Settings > Module Settings > Demiplane PF2e Sync > Your Demiplane Token** and click **Validate token**.

<details>
<summary>Other extensions</summary>

[Bearer Token Grabber](https://chromewebstore.google.com/detail/bearer-token-grabber/hmaeemkadgnleglmmgkklojkcfbcamgj) and [Get Authorization Token](https://chromewebstore.google.com/detail/kipgkanokhilagghiahpbmhkhdacejen) work the same way.

</details>

<details>
<summary>Alternative: using browser DevTools (for technical users)</summary>

1. Log in to [Demiplane Nexus](https://app.demiplane.com) in a desktop browser.
2. Open developer tools (**F12** or **Cmd+Option+I**) and select the **Network** tab.
3. Open a character sheet or refresh one that is already open.
4. Find a request to `https://apiv4.demiplane.com/v1/graphql`.
5. Open the request headers and copy the value of the `Authorization` header (a leading `Bearer ` is fine — the module strips it).
6. Paste into the module settings as above.

</details>

The token is stored only in your browser, never in the Foundry world, so other players and the GM can't see it. Treat it like a password and don't share it. A Demiplane token lasts about a day; when yours runs out, Foundry asks you for a new one.

When several people are connected, changes to a character are pushed to Demiplane from its owner's browser, using the owner's token. The GM's browser only pushes when no player who owns the character is connected, which works for characters the GM owns on Demiplane.

Earlier versions stored a single shared token in the world. The first time the GM opens the world after upgrading, that shared token is removed from the world and kept in the GM's browser only.

## Troubleshooting

**Foundry keeps asking for my token** — Demiplane didn't accept the token. Copy it again with the [steps above](#getting-the-demiplane-token), making sure you are signed in to Demiplane with the account that owns your character, and paste the whole thing.

**"No Demiplane token configured"** — Shown when a change can't be sent to Demiplane because this browser has no token. Use **Update from Demiplane** or **Connect to Demiplane** and Foundry will ask for it, or enter it in the module settings.

**"Demiplane didn't find this character for your account"** — Demiplane only returns characters owned by the account whose token is used. Check the address, and make sure the character's owner connects it with their own token.

**"Couldn't reach Demiplane"** — Foundry couldn't get an answer from Demiplane. Check your internet connection and try again. Your saved token is kept.

**"Could not import ... Nothing on the character was changed"** — The token or the character couldn't be read, so the import stopped before touching your character. The message says why.

**Some items show as unresolved after import** — A few Demiplane items may not have an exact match in the Foundry PF2e compendium yet. The import skips those and lists them in the Demiplane dialog so you can add them manually. The Demiplane icon shifts appearance to red on the linked actor's titlebar while such sync issues are outstanding. A GM can also resolve them for everyone using the [Demiplane Mapping](#mapping-unknown-items-gm-only) screen so future imports pick them up automatically. Feat-granting and ancestry choices increasingly resolve on their own, and a push that conflicts with newer Demiplane edits recovers according to your write level instead of always forcing a re-import.

## Pre-Release Notice

This module is pre-release software. It can result in data loss for the Foundry Actor, the Demiplane character, or both. Back up your world and your Demiplane characters before using it. You'll see a warning dialog each time the module loads as a reminder.

## Compatibility

- Foundry VTT v14+
- PF2e system

## License

MIT

## Acknowledgements

Huge thanks to the beta testers whose feedback shaped this module: **AKA_Kira**, **Anchor89**, and **Greywolf**.

## Support

If this module saves you time at the table, consider supporting development:

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/coop207627)

---

## Regarding the use of AI:

I used AI as a coding assistant while building this. I'm a software engineer with decades of professional experience. I could have written every line myself, but AI let me move faster. I drove the architecture and design decisions, followed industry best practices for code quality, and made sure everything is human-readable and maintainable. The project has SonarCloud quality gates and a full test suite that must pass before any release.

Think of it like driving a car instead of walking. I plan the route, decide the stops along the way, and AI gets me to the destination faster than I could on foot. But I'm still the one behind the wheel.

If you don't want to use tools written with AI assistance, then I respect that decision. That's why I'm transparent about it. You can make up your own mind.
