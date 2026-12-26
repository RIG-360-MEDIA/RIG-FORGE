// "Always ask me before …": the pure parts. Every mix of facts, and every way to write a folder.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { test } from 'node:test'

import { pathsIn, placeFits, plainPath } from '../../../lib/coworkers/asks-first'
import { assemble } from '../../../lib/coworkers/assemble'
import { LABELS } from '../../../lib/coworkers/labels'
import { THINGS } from '../../../lib/coworkers/own-rules'
import { decide, type PolicyInput } from '../../../lib/coworkers/policy'
import { factsAgain } from '../../../lib/coworkers/rule-trial'
import { RISKS } from '../../../lib/coworkers/tools'

function* everyMix(): Generator<PolicyInput> {
  const bool = [false, true]
  for (const risk of RISKS) for (const refusal of [null, 'N01'] as const) for (const label of LABELS) for (const sawOutsideText of bool) for (const outsideFirm of bool)
    for (const [unknownOutgoing, unknownPlaces] of [[0, 0], [1, 0], [1, 1]] as const) for (const allowRule of bool) for (const repeat of bool) for (const seniorUserId of [null, 'meera'])
      yield { risk, refusal, label, sawOutsideText, outsideFirm, unknownOutgoing, unknownPlaces, allowRule, repeat, seniorUserId }
}

test('every mix: an own rule turns going on into asking, and changes nothing else', () => {
  let turned = 0
  for (const i of everyMix()) {
    const [was, is] = [decide(i), decide({ ...i, askFirst: true })]
    if (was.kind === 'allow') { turned += 1; assert.deepEqual(is, { kind: 'ask', why: 'own-rule', needsStepUp: false, seniorUserId: null }, JSON.stringify(i)) } else assert.deepEqual(is, was, JSON.stringify(i))
    assert.deepEqual(decide({ ...i, askFirst: false }), was)
  }
  assert.ok(turned > 100)
})

test('every mix: what is stored of a step is enough to try a new rule on it', () => {
  for (const i of everyMix()) {
    const d = decide(i)
    const stored = { risk: i.risk, status: d.kind === 'refuse' ? 'refused' : 'done', asked: d.kind === 'ask', seniorUserId: d.kind === 'ask' ? d.seniorUserId : null }
    const again = factsAgain(stored)
    if (d.kind === 'refuse') { assert.equal(again, null); continue }
    assert.equal(decide(again!).kind, d.kind, JSON.stringify(i))
    assert.equal(decide({ ...again!, askFirst: true }).kind, decide({ ...i, askFirst: true }).kind, JSON.stringify(i))
    const [mine, real] = [decide({ ...again!, seniorUserId: 'new' }), decide({ ...i, seniorUserId: 'new' })]
    assert.deepEqual([mine.kind, mine.kind === 'ask' && mine.seniorUserId], [real.kind, real.kind === 'ask' && real.seniorUserId], JSON.stringify(i))
  }
})

test('a folder is the same folder however it is written, and nothing else is', () => {
  const rule = { kind: 'folder' as const, id: 'X:\\Tenders' }
  const fits = (args: unknown): boolean => placeFits(rule, { tool: 'pc', args, projectId: null })
  for (const p of ['X:\\Tenders', 'x:\\tenders\\a.pdf', 'X:/Tenders/2026/a.pdf', 'X:\\Work\\..\\Tenders\\a.pdf', 'X:\\Tenders.\\a.pdf', '\\\\?\\X:\\Tenders\\a.pdf', ' X:\\Tenders \\a.pdf', 'X:a.pdf']) assert.ok(fits({ path: p }), p)
  for (const p of ['X:\\Tenders2\\a.pdf', 'X:\\Tend', 'Y:\\Tenders\\a.pdf', 'X:\\Work\\Tenders\\a.pdf', 'X:\\Tenders\\..\\Work\\a.pdf']) assert.ok(!fits({ path: p }), p)
  assert.ok(fits({ files: [{ from: 'C:\\a.pdf', to: 'X:\\Tenders\\a.pdf', seen: 'z' }] }), 'deep inside a list')
  assert.ok(fits({ words: 'plan' }) && fits({ folder: null }), 'no place named: it cannot be told, so it asks')
  assert.ok(placeFits({ kind: 'folder', id: 'X:\\' }, { tool: 'pc', args: { path: 'x:\\a\\b.pdf' }, projectId: null }))
  assert.ok(placeFits({ kind: 'folder', id: 'C:\\निविदा' }, { tool: 'pc', args: { path: 'c:/निविदा/क.pdf' }, projectId: null }))
  assert.equal(plainPath('Tenders\\a.pdf'), null)
  assert.equal(plainPath('//?/X:/Tenders'), 'x:\\tenders')
  // A whole drive, as it is kept.
  const drive = (path: string): boolean => placeFits({ kind: 'folder', id: plainPath('X:/')! }, { tool: 'pc', args: { path }, projectId: null })
  assert.deepEqual(['X:\\b.pdf', 'x:/a/b.pdf', 'X:\\', 'X:', 'X:b.pdf', 'C:\\b.pdf'].map(drive), [true, true, true, true, true, false])
  assert.deepEqual(pathsIn({ a: 'hello C:\\x', b: ['C:\\y'] }), ['C:\\y'])
  // Very many files in one list: still quick, and nothing breaks.
  assert.ok(!fits({ files: Array.from({ length: 20_000 }, (_, i) => ({ from: `C:\\a\\${i}.pdf` })) }))
})

test('a project fits by the job or by what the step names', () => {
  const rule = { kind: 'project' as const, id: 'p1' }
  assert.ok(placeFits(rule, { tool: 'tasks', args: {}, projectId: 'p1' }))
  assert.ok(placeFits(rule, { tool: 'tasks', args: { project: { id: 'p1', name: 'x' } }, projectId: null }))
  assert.ok(!placeFits(rule, { tool: 'tasks', args: { project: { id: 'p2', name: 'p1 tower' } }, projectId: 'p3' }))
  assert.ok(placeFits(null, { tool: 'tasks', args: {}, projectId: null }))
})

test('everything on the form is a real step that could go on without a question, and stands there once', () => {
  const nothing = new Proxy(function none(): void {} as object, { get: (): unknown => nothing }) as never
  const { registry } = assemble({
    db: nothing, orgIds: ['o'], keys: nothing, commandKey: generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'), forgeHosts: ['forge.example'], atOnce: 1, modelPlaces: 1,
    call: nothing, search: nothing, fetcher: nothing, forge: nothing, google: nothing, office: { box: 'x', readable: [] }, onError: () => {},
  })
  const acts = Object.values(THINGS).flatMap((t) => t.acts)
  assert.equal(new Set(acts).size, acts.length)
  for (const a of acts) { const d = registry.find(...(a.split('.') as [string, string])); assert.ok(d && ['R', 'D', 'C'].includes(d.risk), a) }
  // Every way into the mail is on the form, or "always ask me before looking in my mail" would have a hole.
  const mail = registry.list().filter((t) => ['mail', 'mailbox', 'mailwatch', 'day'].includes(t.id)).flatMap((t) => Object.entries(t.actions).filter(([, d]) => ['R', 'D', 'C'].includes(d.risk)).map(([a]) => `${t.id}.${a}`))
  assert.deepEqual(mail.filter((a) => !acts.includes(a)), ['mailwatch.list'])
  assert.ok(mail.length >= 14, String(mail.length))
  // The same for everything that changes something on the person's own PC.
  const pc = registry.list().filter((t) => ['apps', 'pc'].includes(t.id)).flatMap((t) => Object.entries(t.actions).filter(([, d]) => ['D', 'C'].includes(d.risk)).map(([a]) => `${t.id}.${a}`))
  assert.deepEqual(pc.filter((a) => !acts.includes(a)), [])
  assert.ok(pc.length >= 11, String(pc.length))
})
