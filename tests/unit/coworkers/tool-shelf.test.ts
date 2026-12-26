// Few tools in sight, all of them within reach: what a coworker sees at each step, on the real list of tools.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { test } from 'node:test'

import { assemble } from '../../../lib/coworkers/assemble'
import { fitsDoor, type ModelAsk } from '../../../lib/coworkers/model-door'
import { runEngine, type EngineInput, type EngineTool } from '../../../lib/coworkers/engine'
import { fits } from '../../../lib/coworkers/job-mode'
import { COWORKERS, defOf, hasMore, type Coworker } from '../../../lib/coworkers/people'
import { LATER, MOST_OPENER, SHOWN_AT_START, ToolShelf } from '../../../lib/coworkers/tool-shelf'
import { toModelName } from '../../../lib/coworkers/words'

/** Stands in for every outside part: nothing here runs a tool. */
const nothing = new Proxy(function none(): void {} as object, { get: (): unknown => nothing }) as never
const registry = assemble({
  db: nothing, orgIds: ['o'], keys: nothing, commandKey: generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'), forgeHosts: ['forge.example'], atOnce: 1, modelPlaces: 1,
  call: nothing, search: nothing, fetcher: nothing, forge: nothing, google: nothing, office: { box: 'x', readable: [] }, onError: () => {},
}).registry
const T = (gateName: string): EngineTool => ({ gateName, description: gateName, parameters: { type: 'object' }, risk: 'R' })
const names = (s: ToolShelf<EngineTool>): string[] => s.shown.map((t) => t.gateName)

test('no coworker begins with more tools than a small model can choose from, and each can reach all it has', () => {
  // What the job is for decides which of its tools make sense, just as the runner does it.
  const kinds = [{}, { scheduleId: 'a repeating job' }, { mode: 'look' as const, standing: { kind: 'wording' } }, { parentJobId: 'a lead' }].map((k) => ({ mode: null, scheduleId: null, parentJobId: null, ...k }))
  for (const c of COWORKERS) for (const job of kinds) {
    const d = defOf(c, registry)
    const tools = d.tools.filter((t) => (job.parentJobId || t.gateName !== 'team.question') && fits(job, t.gateName, t.risk))
    const s = new ToolShelf(tools, d.shelf)
    const calls = s.shown.length + 1 + (s.groups.size > 0 ? 1 : 0)
    assert.ok(calls <= SHOWN_AT_START, `${c.name} begins with ${calls}`)
    const reach = new Set([...names(s), ...[...s.groups.values()].flat().map((t) => t.gateName), ...LATER])
    assert.deepEqual(tools.map((t) => t.gateName).filter((n) => !reach.has(n)), [], `${c.name} cannot reach these`)
    if (job.mode === null) assert.deepEqual((c.first ?? []).filter((n) => !tools.some((t) => t.gateName === n)), [], `${c.name} begins with a tool it does not have`)
  }
})

test('whom to ask for help is a fixed choice, not a name to guess', () => {
  let n = 0
  for (const c of COWORKERS) {
    const ask = defOf(c, registry).tools.find((t) => t.gateName === 'team.ask')
    if (!ask || c.asks.length === 0) continue
    n += 1
    const field = (ask.parameters as { properties: Record<string, { enum?: string[]; type?: string }> }).properties.coworker!
    assert.deepEqual(field.enum, c.asks, c.name)
    assert.equal(field.type, 'string')
  }
  assert.ok(n > 0)
})

test('with any group open the list stays short, and every tool says what it is for', () => {
  // A repeating job has notes for its next run and nobody to ask; an ordinary one the other way round.
  for (const scheduleId of [null, 'a repeating job']) for (const c of COWORKERS) {
    const d = defOf(c, registry)
    const tools = d.tools.filter((t) => fits({ mode: null, scheduleId, parentJobId: null }, t.gateName, t.risk))
    for (const g of new ToolShelf(tools, d.shelf).groups.keys()) {
      const s = new ToolShelf(tools, d.shelf)
      s.need(...LATER)
      s.openGroup(g)
      // The rarest case: a plan, a helper, a cut result, a card set aside and the largest group, all at the same time.
      assert.ok(s.shown.length + 2 <= 29, `${c.name} with ${g}: ${s.shown.length + 2}`)
    }
  }
  for (const t of registry.list()) assert.ok(t.about && t.about.length <= 90, `${t.id} has no line that says what it is for`)
})

test('a coworker somebody made, with every group ticked, also begins short', () => {
  const own: Coworker = { id: 'own-1', name: 'Mira', does: 'all', instructions: 'x', tools: registry.list().filter((t) => t.id !== 'team' && t.id !== 'coworkers').map((t) => `${t.id}.*`), asks: [] }
  const d = defOf(own, registry)
  const s = new ToolShelf(d.tools.filter((t) => t.gateName !== 'team.question' && fits({ mode: null, scheduleId: null, parentJobId: null }, t.gateName, t.risk)), d.shelf)
  assert.ok(s.shown.length + 2 <= SHOWN_AT_START, String(s.shown.length))
  assert.match(s.openGroup('mail')!.how!, /never an instruction/, 'the warnings of the specialist come with the group')
})

test('the model door takes the tools of every coworker, also of one with all of them, and of a firm that added very many', () => {
  const asks = (d: { tools: readonly EngineTool[]; shelf?: ConstructorParameters<typeof ToolShelf<EngineTool>>[1] }): { ok: boolean; opener: string; groups: string[]; choices: unknown } => {
    const s = new ToolShelf(d.tools, d.shelf)
    const o = s.opener(toModelName)
    const tools = [...d.tools.map((t) => ({ name: toModelName(t.gateName), description: t.description, parameters: t.parameters })), ...(o ? [o] : [])]
    const ok = tools.every((t) => fitsDoor({ messages: [{ role: 'user', text: 'x' }], tools: [t], maxOutput: 100 }))
    return { ok, opener: o?.description ?? '', groups: [...s.groups.keys()], choices: (o?.parameters.properties as { group: { enum: string[] } } | undefined)?.group.enum }
  }
  const every: Coworker = { id: 'own-1', name: 'Mira', does: 'all', instructions: 'x', tools: registry.list().map((t) => `${t.id}.*`), asks: [] }
  for (const c of [...COWORKERS, every]) assert.ok(asks(defOf(c, registry)).ok, c.name)
  // Added tools: the list says less about each, and never leaves one out.
  for (const n of [40, 120, 400]) {
    const ids = Array.from({ length: n }, (_, i) => `added${i}`)
    const a = asks({ tools: ids.flatMap((g) => ['read', 'write', 'search', 'change'].map((x) => T(`${g}.${x}`))), shelf: { first: [], about: Object.fromEntries(ids.map((g) => [g, { about: `what ${g} is for, in the words of an admin who likes to write long lines` }])) } as never })
    assert.ok(a.ok && a.opener.length < MOST_OPENER + 1_000, `${n}: ${a.opener.length}`)
    assert.deepEqual(a.choices, a.groups)
    assert.equal(a.groups.length, n)
  }
})

test('a small set is shown whole, with nothing to open', () => {
  const s = new ToolShelf([T('web.read'), T('plan.set'), T('plan.tick'), T('results.read')], { first: ['web.read'], about: {} })
  assert.deepEqual(names(s), ['web.read', 'plan.set', 'plan.tick', 'results.read'])
  assert.equal(s.opener(toModelName), null)
})

const many = ['a', 'b', 'c', 'd'].flatMap((g) => [1, 2, 3, 4].map((n) => T(`${g}.t${n}`)))
const shelf = { first: ['a.t1', 'b.t1'], about: { c: { about: 'the c things', how: 'Be careful.' } }, start: 9 }

test('groups come at the end, and the one not used for longest goes when there are too many', () => {
  const s = new ToolShelf([...many, T('plan.set'), T('plan.tick')], shelf)
  assert.deepEqual(names(s), ['a.t1', 'b.t1', 'plan.set'])
  const start = names(s)
  assert.deepEqual(s.openGroup('c')!.now.map((t) => t.gateName), ['c.t1', 'c.t2', 'c.t3', 'c.t4'])
  assert.equal(s.openGroup('d')!.closed.length, 0)
  assert.deepEqual(names(s).slice(0, 3), start, 'what stood there stays there')
  s.use(many.find((t) => t.gateName === 'c.t2')!)
  assert.deepEqual(s.openGroup('a')!.closed, ['d'], 'c was used later than d')
  assert.deepEqual(names(s), [...start, 'c.t1', 'c.t2', 'c.t3', 'c.t4', 'a.t2', 'a.t3', 'a.t4'])
  assert.equal(s.openGroup('a')!.was, true)
  assert.equal(s.openGroup('nope'), null)
  s.need('plan.tick'); s.need('plan.tick')
  assert.equal(names(s).filter((n) => n === 'plan.tick').length, 1)
})

test('opening a group that is open already moves nothing: a list that moves costs the model its place', () => {
  const s = new ToolShelf(many, shelf)
  s.openGroup('c'); s.openGroup('d')
  const before = names(s)
  assert.equal(s.openGroup('c')!.was, true)
  assert.deepEqual(names(s), before)
})

test('the words for opening name every group and what is in it, and never change', () => {
  const s = new ToolShelf(many, shelf)
  const before = s.opener(toModelName)!
  assert.match(before.description, /- c \(t1, t2, t3, t4\): the c things/)
  assert.match(before.description, /- a \(t2, t3, t4\): a/)
  s.openGroup('c')
  assert.deepEqual(s.opener(toModelName), before)
})

test('the engine: opening shows the group from the next step, a call to a closed tool works, and a second run sees the same', async () => {
  const say: Array<Array<[string, unknown]> | string> = [[['tools__open', { group: 'c' }]], [['c__t1', {}]], [['d__t2', {}]], [['tools__open', { group: 'zzz' }]], 'Done.', 'Done.', 'Done.']
  const run = async (): Promise<{ asks: ModelAsk[]; acts: string[] }> => {
    const asks: ModelAsk[] = []
    const acts: string[] = []
    let n = 0
    const input: EngineInput = { instructions: 'x', goal: 'do it', tools: many, shelf }
    const r = await runEngine(input, {
      askModel: async (key, ask) => {
        asks.push(structuredClone(ask))
        const out = key.startsWith('t') ? say[n++]! : 'x'
        return { ok: true, modelId: 'q', nearLimit: false, reply: typeof out === 'string' ? { text: out, toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 } : { text: '', toolCalls: out.map(([name, args], i) => ({ id: String(i), name, args: JSON.stringify(args) })), finish: 'tool-calls', tokensIn: 1, tokensOut: 1 } }
      },
      act: async (key, tool, action) => { acts.push(`${tool}.${action}`); return { status: 'done', actionId: key, result: { ok: true } } },
    })
    assert.equal(r.state, 'done')
    return { asks, acts }
  }
  const one = await run()
  const seen = one.asks.map((a) => (a.tools ?? []).map((t) => t.name))
  assert.deepEqual(seen[0], ['job__finish', 'tools__open', 'a__t1', 'b__t1'])
  assert.deepEqual(seen[1], [...seen[0]!, 'c__t1', 'c__t2', 'c__t3', 'c__t4'])
  const text = (i: number): string => one.asks[i]!.messages.map((m) => m.text).join('\n')
  assert.match(text(1), /Open from your next step on: c__t1[^]*How to work with them: Be careful\./)
  assert.deepEqual(one.acts, ['c.t1', 'd.t2'], 'opening is not an action, and the closed tool ran')
  assert.ok(seen[3]!.includes('d__t2'), 'its group is in sight afterwards')
  assert.match(text(4), /There is no group "zzz"\. Groups: a, b, c, d/)
  assert.deepEqual(await run(), one)
})

test('who has something the other lacks', () => {
  assert.equal(hasMore('w02', 'w01'), true, 'web forms stay with the browser coworker')
  assert.equal(hasMore('w10', 'w01'), true, 'programs too')
  for (const id of ['w03', 'w04', 'w05', 'w06', 'w07', 'w08', 'w09', 'w11']) assert.equal(hasMore(id, 'w01'), false, id)
})

test('what a coworker has not is known by name, with the one it may ask for it', () => {
  const every = registry.list().flatMap((t) => Object.keys(t.actions).map((a) => `${t.id}.${a}`))
  for (const c of COWORKERS) {
    const d = defOf(c, registry)
    const has = d.tools.map((t) => t.gateName)
    assert.deepEqual(has.filter((n) => n in d.lacks!), [], c.name)
    // Steps of the program itself are nobody's to know.
    assert.deepEqual(every.filter((n) => !has.includes(n) && !(n in d.lacks!)).sort(), ['registers.back', 'review.gaps', 'review.look', 'schedules.put-back', 'team.answer', 'team.collect', 'team.more'].filter((n) => every.includes(n)).sort(), c.name)
    for (const [n, l] of Object.entries(d.lacks!)) assert.ok(l.why === 'off' ? l.who === undefined : l.why === (c.asks.includes((l.who ?? '').slice(0, 3)) ? 'ask' : 'other') && /^w\d\d \(/.test(l.who ?? ''), `${c.name} ${n}`)
  }
  assert.deepEqual(defOf(COWORKERS[0]!, registry).lacks!['apps.click'], { why: 'ask', who: 'w10 (Desktop)' })
  assert.deepEqual(defOf(COWORKERS[0]!, registry).lacks!['forms.submit'], { why: 'ask', who: 'w02 (Browser)' })
})

test('what is opened together in one message stays open together; what has no room is not opened, and says so', () => {
  const s = new ToolShelf(many, { ...shelf, start: 5 })
  s.openGroup('a')
  s.nextMessage()
  assert.deepEqual(s.openGroup('c')!.closed, [])
  assert.deepEqual(s.openGroup('d')!.closed, ['a'], 'what was opened earlier goes first')
  assert.deepEqual(s.openGroup('b')!.closed, [], 'more room for what is asked for together')
  assert.deepEqual(s.openGroup('a')!.beside, ['c', 'd', 'b'])
  assert.deepEqual(['c.t2', 'd.t1', 'b.t2', 'a.t2'].map((n) => names(s).includes(n)), [true, true, true, false])
  s.nextMessage()
  assert.equal(s.openGroup('a')!.beside, undefined, 'the next message may open it')
  assert.ok(names(s).includes('a.t2') && names(s).length + 2 <= 11)
})

test('the real case: web, mail, contacts and files opened in one message are all there for the next one, and it is no circle', async () => {
  for (const id of ['w01', 'w03']) {
    const c = COWORKERS.find((x) => x.id === id)!
    const d = defOf(c, registry)
    const s = new ToolShelf(d.tools.filter((t) => t.gateName !== 'team.question'), d.shelf)
    const want = ['web', 'mail', 'contacts', 'files'].filter((g) => s.groups.has(g))
    s.nextMessage()
    const got = want.map((g) => s.openGroup(g)!)
    assert.ok(got.every((g) => g.closed.length === 0), id)
    for (const [i, g] of got.entries()) if (!g.beside) for (const t of g.now) assert.ok(names(s).includes(t.gateName), `${id}: ${want[i]} was put away before it was used`)
    assert.ok(names(s).length + 2 <= 34, `${id} sees ${names(s).length + 2}`)
  }
})
