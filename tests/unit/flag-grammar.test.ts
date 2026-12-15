// RT-B-09: one on/off grammar for every flag, written in config/flags.json
// ("flagGrammar") and enforced by the loader: on = "1" or "true", off = unset,
// "", "0" or "false" (trimmed, any case), anything else refused. Legacy call
// sites that accept only one spelling are reported when the env value would
// be read differently by the call site than by the grammar.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import flagsFile from '../../config/flags.json'
import { FLAG_GRAMMAR, parseFlagsFile, parseSwitch, switchProblems } from '../../lib/config/flags'

test('config/flags.json documents the one grammar, and it is the one the loader uses', () => {
  assert.deepEqual((flagsFile as { flagGrammar?: unknown }).flagGrammar && {
    on: (flagsFile as { flagGrammar: { on: string[] } }).flagGrammar.on,
    off: (flagsFile as { flagGrammar: { off: string[] } }).flagGrammar.off,
  }, { on: [...FLAG_GRAMMAR.on], off: [...FLAG_GRAMMAR.off] })
  assert.deepEqual([...FLAG_GRAMMAR.on], ['1', 'true'])
  assert.deepEqual([...FLAG_GRAMMAR.off], ['', '0', 'false'])
})

test('parseSwitch: 1/true on, unset/""/0/false off, trimmed and any case; anything else throws', () => {
  for (const v of ['1', 'true', ' TRUE ', 'True']) assert.equal(parseSwitch(v), true, v)
  for (const v of [undefined, '', ' ', '0', 'false', 'FALSE']) assert.equal(parseSwitch(v), false, String(v))
  for (const v of ['yes', 'on', '2', 'truee', 'off']) assert.throws(() => parseSwitch(v, 'X'), /X=/, v)
})

test('parseFlagsFile refuses another grammar always, and a missing one for the real file (requireGrammar)', () => {
  const flags = { RAG_X: { kind: 'switch', default: null, onWhen: '1', whenUnset: 'off', readBy: 'x' } }
  assert.throws(() => parseFlagsFile({ flags }, { requireGrammar: true }), /flagGrammar/)
  assert.throws(() => parseFlagsFile({ flagGrammar: { on: ['yes'], off: ['no'] }, flags }), /flagGrammar/)
  assert.ok(parseFlagsFile({ flagGrammar: { on: ['1', 'true'], off: ['', '0', 'false'] }, flags }, { requireGrammar: true }).RAG_X)
  // A test's synthetic definitions need no grammar block.
  assert.ok(parseFlagsFile({ flags }).RAG_X)
})

test('switchProblems: a value outside the grammar, or one a legacy call site reads differently, is reported', () => {
  assert.deepEqual(switchProblems({}), [])
  assert.deepEqual(switchProblems({ ASSISTANT_ENABLED: 'true', RAG_HYBRID: '1' }), [])
  const outside = switchProblems({ RAG_HYBRID: 'yes' })
  assert.equal(outside.length, 1)
  assert.match(outside[0]!, /RAG_HYBRID=.*not in the flag grammar/)
  const legacy = switchProblems({ ASSISTANT_ENABLED: '1' })
  assert.equal(legacy.length, 1)
  assert.match(legacy[0]!, /ASSISTANT_ENABLED=.*on by the flag grammar.*lib\/llm\/provider\.ts.*off/)
})
