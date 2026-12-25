// What an admin closes is taken out of the coworker, and every tool there is can be closed or is needed by all.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { test } from 'node:test'

import { assemble } from '../../../lib/coworkers/assemble'
import { allows, COWORKERS, defOf, findCoworker } from '../../../lib/coworkers/people'
import { ALWAYS_OPEN, closedTools, less, TOOL_KINDS } from '../../../lib/coworkers/rights'

const nothing = new Proxy(function none(): void {} as object, { get: (): unknown => nothing }) as never
const { registry } = assemble({
  db: nothing, orgIds: ['o'], keys: nothing, commandKey: generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'), forgeHosts: ['forge.example'], atOnce: 1, modelPlaces: 1,
  call: nothing, search: nothing, fetcher: nothing, forge: nothing, google: nothing, office: { box: 'x', readable: [] }, onError: () => {},
})

test('a new tool of Forge must stand in a kind that can be closed, or on the list of what everybody needs', () => {
  const kinds = Object.values(TOOL_KINDS).flatMap((k) => k.tools)
  const known = new Set([...kinds, ...ALWAYS_OPEN, 'connections'])
  assert.deepEqual(registry.list().map((t) => t.id).filter((id) => !known.has(id)), [])
  for (const k of Object.values(TOOL_KINDS)) assert.equal(new Set(k.tools).size, k.tools.length)
  assert.deepEqual(kinds.filter((k) => ALWAYS_OPEN.includes(k)), [])
})

test('closed tools and coworkers are gone from the list, from what is open at the start and from the words', () => {
  const head = findCoworker('w01')!
  const without = ['tools:web', 'tools:social', 'coworker:w11', 'coworker:w03']
  const c = less(head, without)!
  assert.ok(!allows(c, 'web', 'search') && !allows(c, 'social', 'post') && allows(c, 'files', 'read'))
  assert.ok(allows(head, 'web', 'search'), 'the coworker of everybody else stays as it is')
  const def = defOf(c, registry)
  assert.ok(def.tools.length > 0 && !def.tools.some((t) => /^(web|social)\./.test(t.gateName)))
  assert.ok(!/w11|w03/.test(def.instructions) && /w05/.test(def.instructions))
  assert.ok(!def.shelf!.first.some((f) => f.startsWith('web.')) && def.shelf!.first.length > 0)
  assert.equal(less(findCoworker('w11')!, without), null)
})

test('whatever is closed, nobody ever gets a tool they did not have', () => {
  const sets = [[], ['tools:none'], ['tools:web'], ['tools:toString', 'coworker:'], Object.keys(TOOL_KINDS).map((k) => `tools:${k}`)]
  for (const c of COWORKERS) for (const set of sets) assert.ok(less(c, set)!.tools.every((t) => c.tools.includes(t)) && less(c, set)!.asks.every((a) => c.asks.includes(a)))
  assert.deepEqual([...closedTools(['tools:nothing-like-it', 'added:x', 'coworker:w02'])], [])
  // With everything closed the ways of working are still there.
  assert.ok(allows(less(findCoworker('w01')!, sets.at(-1)!)!, 'plan', 'set'))
})

test('waiting for emails goes with the emails and with the jobs that begin later; drafts and labels go with the emails', () => {
  for (const what of ['tools:mail', 'tools:repeating']) assert.ok(closedTools([what]).has('mailwatch'), what)
  assert.deepEqual([closedTools(['tools:mail']).has('mailbox'), closedTools(['tools:repeating']).has('mail'), closedTools(['tools:calendar']).has('mailwatch')], [true, false, false])
  const c = less(findCoworker('w08')!, ['tools:mail'])!
  assert.ok(!c.tools.some((t) => /^(?:mail|mailbox|mailwatch|day)\./.test(t)) && allows(c, 'calendar', 'list'))
})
