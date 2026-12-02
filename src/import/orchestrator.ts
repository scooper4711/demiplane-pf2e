/**
 * ImportOrchestrator - Coordinates full character import from Demiplane into Foundry PF2e.
 *
 * Key architecture decisions:
 * - Items are resolved from compendium via slug matching (strip -rm suffix)
 * - ChoiceSet prompts are suppressed by wrapping preCreate during import (via
 *   libWrapper when available, otherwise a direct prototype patch)
 * - Feats get system.location and system.level.taken set from Demiplane sourceRow
 * - Feats granted by other feats' ChoiceSets are skipped (deduplication)
 * - Feats granted by GrantItem rules (e.g. background → Assurance) are detected and skipped
 * - Class features are created by PF2e's native Granted rules, not imported directly
 * - Import order: ancestry → heritage → background → class (sequential), then feats (batch)
 *
 * This class is a thin driver: it fetches engines, stamps bookkeeping flags,
 * installs the ChoiceSetHandler and preCreateItem hook, then runs an ordered
 * pipeline of `ImportPhase` objects (see ./phases.js) inside the try/finally.
 */

import type { DemiplaneClient } from "@scooper4711/demiplane-api";
import type { DemiplaneEngineEntry, ImportOptions, ImportSummary } from "../core/index.js";
import {
  MODULE_ID,
  debugLog,
  toUserFacingSyncError,
  readConfiguredToken,
  cleanToken,
  PF2E_ENGINE_SOURCE,
  NOT_PATHFINDER_MESSAGE,
  isPathfinderCharacter,
  computeEngineSig,
} from "../core/index.js";

import { ChoiceSetHandler, formatChoiceSetFallback } from "./choices/index.js";
import { getChoiceOverrides } from "../sync/index.js";
import { findVariantMismatches, type FoundryVariantSettings } from "./variant-check.js";

import { resolveGrantedFeatsBySlug, resolveGrantBuilderSelections } from "./shared/index.js";
import {
  buildSelectionData,
  categorizeEngines,
  LoreItemsPhase,
  EquipmentPhase,
  SequentialItemsPhase,
  ResolveGrantsPhase,
  BatchItemsPhase,
  PostProcessingPhase,
  RemoveDuplicatesPhase,
  type ImportContext,
  type ImportPhase,
} from "./phases.js";

/** Journal title that maps to the Foundry Campaign Notes biography field. */
const CAMPAIGN_JOURNAL_TITLE = "Campaign";

/**
 * Foundry path for the Campaign "Notes" field (Biography tab → Campaign
 * section). This is distinct from `biography.backstory`, which is the
 * Personality-tab backstory fed by the `character_campaign_other` engine.
 */
const CAMPAIGN_NOTES_PATH = "system.details.biography.campaignNotes";

/** A successfully read Demiplane character, as the import pipeline needs it. */
interface FetchedCharacter {
  engines: DemiplaneEngineEntry[];
  updated: string | null;
  cacheEngineIds: string[];
}

/**
 * A `preCreateItem` hook that marks every item created on `actor` as imported.
 * `updateSource` stamps the flag before persistence without triggering a second
 * round of hooks. It exists at runtime but is not in the published types, hence
 * the narrow cast (not a blanket `as never`).
 */
function stampImportedOnCreate(actor: Actor): (...args: unknown[]) => void {
  return ((item: Item) => {
    if (item.parent?.id !== actor.id) return;
    // eslint-disable-next-line no-restricted-syntax -- `updateSource` exists at runtime but is not in the published Item type
    (item as unknown as { updateSource: (data: Record<string, unknown>) => void }).updateSource({
      [`flags.${MODULE_ID}.imported`]: true,
    });
  }) as (...args: unknown[]) => void;
}

export class ImportOrchestrator {
  private readonly client: DemiplaneClient | undefined;

  /**
   * @param client - The Demiplane API client used to fetch character data and
   *   journals. Optional only so unit tests can construct an orchestrator with a
   *   partial fake; in the module it is always wired (see module.ts). Without a
   *   client the character read cannot run and import reports an error.
   */
  constructor(client?: DemiplaneClient) {
    this.client = client;
  }

  async importCharacter(actor: Actor, characterId: string, options: ImportOptions = {}): Promise<ImportSummary> {
    const { token, beforeWrite } = options;
    const summary: ImportSummary = {
      itemsImported: 0,
      itemsSkipped: 0,
      unmapped: [],
      unresolvedChoices: [],
      errors: [],
      log: [],
    };

    const fetched = await this.fetchCharacterEngines(characterId, token, summary);
    if (!fetched) {
      summary.aborted = true;
      return summary;
    }
    // Only now, with the character safely read, may the caller clear the actor.
    await beforeWrite?.();
    await this.storeBaseline(actor, fetched);

    // eslint-disable-next-line no-console -- single always-on log per pull
    console.info(`${MODULE_ID} | Pulled character data from Demiplane (${characterId})`);

    const handler = await this.runPipeline(actor, characterId, fetched, summary);
    this.collectFindings(handler, fetched.engines, summary);

    await actor.setFlag(MODULE_ID, "lastImportTimestamp", Date.now());
    await this.importJournals(actor, characterId);
    return summary;
  }

  /**
   * Stores the conflict-detection baseline: Demiplane's `updated` timestamp and
   * a snapshot of the engine content, so a later benign `updated` bump (e.g. the
   * Demiplane sheet being open) isn't mistaken for a conflict.
   */
  private async storeBaseline(actor: Actor, fetched: FetchedCharacter): Promise<void> {
    const { engines, updated } = fetched;
    if (updated) {
      await actor.setFlag(MODULE_ID, "lastUpdated", updated);
      debugLog(`[import] stored lastUpdated=${updated}`);
    } else {
      debugLog(`[import] character has no updated timestamp; leaving lastUpdated unchanged`);
    }
    await actor.setFlag(MODULE_ID, "engineSig", computeEngineSig(engines));
    debugLog(`[import] stored engineSig for ${engines.length} engines`);
  }

  /**
   * Runs the ordered import phases with the ChoiceSet handler and the
   * imported-flag hook installed, and returns the handler so its findings can
   * be drained.
   *
   * ChoiceSet handling is per-import so concurrent imports of different actors
   * don't share engines/overrides/fallbacks. The handler's prototype patch is
   * ref-counted and routes by actor id.
   */
  private async runPipeline(
    actor: Actor,
    characterId: string,
    fetched: FetchedCharacter,
    summary: ImportSummary
  ): Promise<ChoiceSetHandler> {
    const { engines, cacheEngineIds } = fetched;
    const handler = new ChoiceSetHandler();
    // eslint-disable-next-line no-restricted-syntax -- Actor id is not in the published Actor type
    const actorId = (actor as unknown as { id: string }).id ?? characterId;
    handler.beginImport(actorId, actor.name as string | undefined);
    await this.prepareChoiceSetHandler(handler, actor, engines, cacheEngineIds);
    const ctx: ImportContext = {
      engines,
      summary,
      choiceSetHandler: handler,
      categorized: categorizeEngines(engines),
      selectionData: buildSelectionData(engines),
      grantResolvedSlugs: new Set(),
      cacheEngineIds,
    };

    const importHookId = Hooks.on("preCreateItem", stampImportedOnCreate(actor));
    try {
      handler.enable();
      for (const phase of this.buildPipeline()) {
        await phase.run(actor, ctx);
      }
    } finally {
      Hooks.off("preCreateItem", importHookId);
      handler.disable();
      handler.endImport();
    }
    return handler;
  }

  /**
   * Adds what the import couldn't settle on its own to the summary: ChoiceSets
   * that fell back to a guess (as issues, plus structured records for the sync
   * dialog's dropdowns), and variant rules the character relies on that aren't
   * enabled in the world (e.g. Gradual Ability Boosts, Mythic), which would
   * otherwise silently drop content.
   */
  private collectFindings(handler: ChoiceSetHandler, engines: DemiplaneEngineEntry[], summary: ImportSummary): void {
    for (const fallback of handler.drainFallbacks()) {
      summary.errors.push(formatChoiceSetFallback(fallback));
    }
    summary.unresolvedChoices = handler.drainUnresolvedChoices();
    for (const issue of findVariantMismatches(engines, this.readVariantSettings())) {
      summary.errors.push(issue);
    }
  }

  /**
   * Primes the ChoiceSet handler for this import: seeds the engine data and the
   * actor's stored choice overrides, so a re-import honors the player's past
   * decisions instead of re-guessing.
   */
  private async prepareChoiceSetHandler(
    handler: ChoiceSetHandler,
    actor: Actor,
    engines: DemiplaneEngineEntry[],
    cacheEngineIds: string[]
  ): Promise<void> {
    handler.setEngines(engines);
    handler.setChoiceOverrides(getChoiceOverrides(actor));
    handler.setGrantedFeats(await resolveGrantedFeatsBySlug(cacheEngineIds));
    handler.setGrantBuilderSelections(await resolveGrantBuilderSelections(cacheEngineIds));
  }

  private buildPipeline(): ImportPhase[] {
    return [
      new LoreItemsPhase(),
      new EquipmentPhase(),
      new SequentialItemsPhase(),
      new ResolveGrantsPhase(),
      new BatchItemsPhase(),
      new PostProcessingPhase(),
      new RemoveDuplicatesPhase(),
    ];
  }

  /**
   * Reads the PF2e variant-rule settings from the live game. Mythic is a
   * string setting ("disabled" when off); the others are booleans. Accessed via
   * a narrow cast since `game.pf2e.settings` is a runtime shape not in the
   * published Foundry types.
   */
  private readVariantSettings(): FoundryVariantSettings {
    const settings = (
      globalThis as {
        game?: {
          pf2e?: { settings?: { variants?: { gab?: boolean; fa?: boolean }; campaign?: { mythic?: string } } };
        };
      }
    ).game?.pf2e?.settings;
    return {
      gradualAbilityBoosts: settings?.variants?.gab === true,
      mythic: settings?.campaign?.mythic !== undefined && settings.campaign.mythic !== "disabled",
      freeArchetype: settings?.variants?.fa === true,
    };
  }

  private async fetchCharacterEngines(
    characterId: string,
    token: string | undefined,
    summary: ImportSummary
  ): Promise<FetchedCharacter | null> {
    if (!this.client) {
      summary.errors.push("No Demiplane client configured");
      return null;
    }

    // The token argument is an optional explicit override; when absent or empty
    // we fall back to the live setting. That makes "import and push read the
    // same source" structural, not just conventional — a caller that forgets to
    // thread a fresh token still authenticates from the setting rather than
    // reintroducing the import/push divergence this replaced. Normalize the
    // override to decide emptiness so a scheme-only value falls through to the
    // setting; setToken normalizes again (idempotent) for the actual credential.
    const effectiveToken = cleanToken(token ?? "") || readConfiguredToken();
    if (!effectiveToken) {
      summary.errors.push("No authentication token provided");
      return null;
    }

    // Authenticate the shared client and read through it, so import uses the
    // same credential and transport as push: one client, one token, one code
    // path to Demiplane.
    this.client.setToken(effectiveToken);

    try {
      // Check the token on its own first, so a bad token is reported as a token
      // problem rather than as a missing character.
      await this.client.validateToken();
      const character = await this.client.fetchCharacterData(characterId);
      if (character.engines.length === 0) {
        summary.errors.push(`Demiplane returned no data for character ${characterId}`);
        return null;
      }
      if (!isPathfinderCharacter(character.engineCacheIdsBySource)) {
        summary.errors.push(NOT_PATHFINDER_MESSAGE);
        return null;
      }
      const cacheEngineIds = character.engineCacheIdsBySource?.[PF2E_ENGINE_SOURCE] ?? [];
      return {
        // The library types engines as CharacterEngine[]; the importer works in
        // its own structurally-compatible DemiplaneEngineEntry[]. Narrow at this
        // boundary, the single point where library data enters the importer.
        // eslint-disable-next-line no-restricted-syntax -- cross-package structural type at the API boundary
        engines: character.engines as unknown as DemiplaneEngineEntry[],
        updated: character.updated ?? null,
        cacheEngineIds,
      };
    } catch (error) {
      summary.errors.push(this.describeFetchError(error, characterId));
      return null;
    }
  }

  /**
   * Turns a `fetchCharacterData` failure into an import-summary message. The
   * client throws `Character not found: <id>` for an empty result and plain
   * `Error`s for GraphQL/transport failures; token-related failures are
   * translated to plain language, everything else is surfaced verbatim.
   */
  private describeFetchError(error: unknown, characterId: string): string {
    const raw = error instanceof Error ? error.message : String(error);
    if (raw.startsWith("Character not found")) return `Character not found: ${characterId}`;
    return toUserFacingSyncError(error);
  }

  /**
   * Imports the "Campaign" journal entry into the actor's Campaign Notes field
   * (`biography.campaignNotes`). Journal sync is best-effort: any failure is
   * logged and swallowed so it never aborts the surrounding character import.
   *
   * The journal body lives in the `description` field (the server mirrors the
   * `content` write into it), so that is what we read into Campaign Notes.
   */
  private async importJournals(actor: Actor, characterId: string): Promise<void> {
    if (!this.client) {
      debugLog(`[import] no API client configured; skipping journal import`);
      return;
    }
    try {
      const journals = await this.client.fetchCharacterJournals(characterId);
      const campaign = journals.find((journal) => journal.title === CAMPAIGN_JOURNAL_TITLE);
      const notes = campaign?.description ?? "";
      if (notes.length === 0) return;

      await actor.update({ [CAMPAIGN_NOTES_PATH]: notes } as Record<string, unknown>);
      debugLog(`[import] imported Campaign journal → ${CAMPAIGN_NOTES_PATH} (${notes.length} chars)`);
    } catch (error) {
      debugLog(`[import] journal import failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
