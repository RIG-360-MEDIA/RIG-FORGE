// Plan ST1.02.02: collection settings may name a Qdrant alias; a missing alias fails closed (gap F2).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { aliasTarget, resolveCollectionName, CollectionMissingError, type AliasClient } from '../../lib/rag/aliases'

function client(collections: string[], aliases: Record<string, string>, calls: string[] = []): AliasClient {
  return {
    async collectionExists(name) { calls.push(`exists:${name}`); return { exists: collections.includes(name) } },
    async getAliases() { calls.push('aliases'); return { aliases: Object.entries(aliases).map(([alias_name, collection_name]) => ({ alias_name, collection_name })) } },
  }
}

test('an alias name resolves to the collection it points at', async () => {
  const c = client(['trijya_bylaws_e5'], { bylaws_live: 'trijya_bylaws_e5' })
  assert.equal(await aliasTarget(c, 'bylaws_live'), 'trijya_bylaws_e5')
  assert.deepEqual(await resolveCollectionName(c, 'bylaws_live'), { name: 'bylaws_live', collection: 'trijya_bylaws_e5', viaAlias: true })
})

test('a collection name resolves to itself without reading aliases', async () => {
  const calls: string[] = []
  const c = client(['trijya_bylaws_e5'], {}, calls)
  assert.deepEqual(await resolveCollectionName(c, 'trijya_bylaws_e5'), { name: 'trijya_bylaws_e5', collection: 'trijya_bylaws_e5', viaAlias: false })
  assert.deepEqual(calls, ['exists:trijya_bylaws_e5'])
})

test('a missing alias fails closed: an error, never an empty or recreated collection', async () => {
  const c = client(['trijya_bylaws_e5'], { other_live: 'trijya_bylaws_e5' })
  assert.equal(await aliasTarget(c, 'bylaws_live'), null)
  await assert.rejects(resolveCollectionName(c, 'bylaws_live'), CollectionMissingError)
})

test('an alias whose target collection was deleted fails closed', async () => {
  const c = client([], { bylaws_live: 'bylaws_hybrid_v1_20261215' })
  await assert.rejects(resolveCollectionName(c, 'bylaws_live'), CollectionMissingError)
})

test('a request resolves once: a swap during the request does not change its collection', async () => {
  const aliases: Record<string, string> = { bylaws_live: 'col_a' }
  const c = client(['col_a', 'col_b'], aliases)
  const resolved = await resolveCollectionName(c, 'bylaws_live')
  aliases.bylaws_live = 'col_b'
  assert.equal(resolved.collection, 'col_a')
  assert.equal((await resolveCollectionName(c, 'bylaws_live')).collection, 'col_b')
})
