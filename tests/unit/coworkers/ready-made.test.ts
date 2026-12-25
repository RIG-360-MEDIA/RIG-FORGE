import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { argsOf, checkActions } from '../../../lib/coworkers/plugins'
import { onlyThese, READY_MADE } from '../../../lib/coworkers/ready-made'

test('every ready-made service is one an admin could have described: it passes the same check, and its test only reads', () => {
  for (const r of Object.values(READY_MADE)) {
    assert.ok(checkActions('service', r.actions), r.id)
    const t = r.actions.find((a) => a.name === r.test.action)!
    assert.deepEqual([t.risk, t.method, argsOf(t.schema)!.safeParse(r.test.details).success], ['R', 'GET', true])
    // What writes is a send, always: it never runs without a yes.
    assert.ok(r.actions.every((a) => (a.method === 'GET' ? a.risk === 'R' : a.risk === 'S')))
    assert.ok(r.actions.every((a) => a.describe.length <= 120 && !/[—;]/.test(a.describe)))
  }
})

test('only the named parts of an answer', () => {
  assert.equal(onlyThese('[{"a":1,"b":{"c":2,"d":3}},{"b":null}]', ['a', 'b.c']), '[{"a":1,"b":{"c":2}},{"b":null}]')
  assert.equal(onlyThese('{"b":{"c":2,"d":3}}', ['b.c', 'b']), '{"b":{"c":2,"d":3}}')
  assert.equal(onlyThese('not json', ['a']), 'not json')
  assert.equal(onlyThese('{"message":"Moved"}', ['a']), '{"message":"Moved"}', 'nothing fits: shown as it is')
  assert.equal(onlyThese('[]', ['a']), '[]')
  assert.equal(onlyThese('{"a":1}', ['__proto__', 'a']), '{"a":1}')
})

test('parts to keep and the form of answer are for described services only, and in a plain form', () => {
  const a = { name: 'x', describe: 'x', schema: { type: 'object' }, risk: 'R', on: true, method: 'GET', path: '/x' }
  assert.ok(checkActions('service', [{ ...a, keep: ['a.b'], accept: 'application/vnd.x+json' }]))
  assert.equal(checkActions('service', [{ ...a, accept: 'a/b\r\nx: 1' }]), null)
  assert.equal(checkActions('service', [{ ...a, keep: ['a..b'] }]), null)
  assert.equal(checkActions('mcp', [{ name: 'x', describe: 'x', schema: { type: 'object' }, risk: 'R', on: true, keep: ['a'] }]), null)
})
