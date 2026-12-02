import { MODULE_ID } from "../core/index.js";

/**
 * Deletes every item on the actor that was created by a Demiplane import
 * (i.e. carries the `demiplane-pf2e` module flag), returning the number
 * removed. Used before a re-import so previously imported items are replaced
 * rather than duplicated. Centralized here so the "what counts as imported"
 * rule lives in exactly one place.
 */
export async function deleteImportedItems(actor: Actor): Promise<number> {
  const importedItems = actor.items.filter((item) => {
    const moduleFlags = item.flags?.[MODULE_ID] as Record<string, unknown> | undefined;
    return moduleFlags !== undefined;
  });
  return deleteItems(actor, importedItems);
}

/**
 * Deletes every item on the actor, including hand-added ones. Used when a
 * player connects an existing PC to Demiplane and has confirmed that the whole
 * character is replaced.
 */
export async function deleteAllItems(actor: Actor): Promise<number> {
  return deleteItems(actor, Array.from(actor.items));
}

async function deleteItems(actor: Actor, items: Array<{ id: string | null }>): Promise<number> {
  if (items.length === 0) return 0;
  await actor.deleteEmbeddedDocuments(
    "Item",
    items.map((item) => String(item.id))
  );
  return items.length;
}
