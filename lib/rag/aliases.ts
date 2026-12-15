/**
 * Qdrant aliases (plan S1.02, ST1.02.02; gap E8).
 *
 * The collection settings (QDRANT_BYLAWS_COLLECTION, the NAS one) may name an
 * alias such as `bylaws_live` instead of a collection, so a swap or rollback
 * is one alias operation, not a deploy. A name that is neither a collection
 * nor an alias of an existing collection fails closed (gap F2): an error the
 * caller shows as "search unavailable", never an empty or recreated index.
 *
 * A request resolves the name ONCE at its start and uses that collection for
 * every sub-query, so an alias swapped mid-request cannot mix two indexes.
 */

export interface AliasClient {
  collectionExists(name: string): Promise<{ exists: boolean }>
  getAliases(): Promise<{ aliases: Array<{ alias_name: string; collection_name: string }> }>
}

export class CollectionMissingError extends Error {
  constructor(public readonly name: string, reason: string) {
    super(`Search index "${name}" is unavailable: ${reason}`)
    this.name = 'CollectionMissingError'
  }
}

/** The collection an alias points at, or null when `name` is no alias. */
export async function aliasTarget(client: AliasClient, name: string): Promise<string | null> {
  const { aliases } = await client.getAliases()
  return aliases.find((a) => a.alias_name === name)?.collection_name ?? null
}

export interface ResolvedCollection {
  /** The configured name (collection or alias). */
  name: string
  /** The collection that serves it now. */
  collection: string
  viaAlias: boolean
}

/** Resolve a configured name to the collection serving it, failing closed. */
export async function resolveCollectionName(client: AliasClient, name: string): Promise<ResolvedCollection> {
  if ((await client.collectionExists(name)).exists) return { name, collection: name, viaAlias: false }
  const target = await aliasTarget(client, name)
  if (!target) throw new CollectionMissingError(name, 'it is neither a collection nor an alias')
  if (!(await client.collectionExists(target)).exists) throw new CollectionMissingError(name, `its alias points at "${target}", which does not exist`)
  return { name, collection: target, viaAlias: true }
}
