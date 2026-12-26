// Filling several fields, writing in a letter and waiting, as the coworker's tool does them; the PC is played.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { NotDoneError, type ToolContext } from '../../../lib/coworkers/tools'
import { appTools } from '../../../lib/coworkers/tools-apps'

type Said = { what: string; args: Record<string, unknown>; effect: boolean }
type Run = (args: unknown, ctx: ToolContext) => Promise<{ result: unknown }>
function pc(answer: (s: Said, n: number) => unknown) {
  const said: Said[] = []
  const sender = { send: async (_ctx: unknown, _to: string, what: string, args: Record<string, unknown>, effect: boolean) => { const s = { what, args, effect }; said.push(s); return answer(s, said.length) } } as never
  const actions = appTools(sender)[0]!.actions as unknown as Record<string, { run: Run; refuse?: (a: unknown) => string | null; summary: (a: unknown) => string; risk: string }>
  return { said, actions }
}
const ctx = {} as ToolContext
const fields = [{ key: 'a', field: 'Name', text: 'Asha' }, { key: 'b', field: 'City', text: 'Pune' }, { key: 'c', field: 'Date', text: '1.2.27' }]

test('several fields go in from one look; what the program wrote its own way is told, and a field that refuses stops nothing', async () => {
  const { said, actions } = pc((s) => { if (s.args.field === 'City') throw new NotDoneError('not-found'); return { typed: true, now: s.args.field === 'Date' ? '01-Feb-2027' : null } })
  const { result } = await actions.fill!.run({ window: 4, seen: 's1', fields }, ctx)
  assert.deepEqual(result, { filled: [{ field: 'Name' }, { field: 'Date', now: '01-Feb-2027' }], notFilled: [{ field: 'City', why: 'not-found' }] })
  assert.deepEqual(said.map((s) => [s.what, s.args.window, s.args.seen, s.effect]), fields.map(() => ['apps.type', 4, 's1', false]))
})

test('when no field takes anything it is said as not done; a broken line is not hidden; a secret field is refused before anything is typed', async () => {
  const none = pc(() => { throw new NotDoneError('changed-meanwhile') })
  await assert.rejects(none.actions.fill!.run({ window: 4, seen: 's1', fields }, ctx), (e) => e instanceof NotDoneError && e.message === 'changed-meanwhile')
  const broken = pc(() => { throw new Error('line down') })
  await assert.rejects(broken.actions.fill!.run({ window: 4, seen: 's1', fields }, ctx), /line down/)
  assert.equal(broken.said.length, 1)
  const { actions } = pc(() => null)
  assert.equal(actions.fill!.refuse!({ window: 4, seen: 's1', fields }), null)
  assert.equal(actions.fill!.refuse!({ window: 4, seen: 's1', fields: [...fields, { key: 'd', field: 'Password', text: 'x' }] }), 'N02')
  assert.match(actions.fill!.summary({ window: 4, seen: 's1', fields }), /Fill in 3 fields.*"Name", "City", "Date"/)
})

test('stopped by the person, it does not go on to the next field', async () => {
  const stop = new AbortController()
  const { said, actions } = pc(() => { stop.abort(); return { typed: true } })
  await assert.rejects(actions.fill!.run({ window: 4, seen: 's1', fields }, { signal: stop.signal } as ToolContext))
  assert.equal(said.length, 1)
})

test('waiting ends as soon as the window opens, and says so when it never does', async () => {
  const { actions } = pc((_s, n) => ({ programs: ['Mail'], windows: n >= 2 ? [{ program: 'Mail', window: 9, title: 'Export finished' }] : [] }))
  assert.equal(((await actions.wait!.run({ window: null, text: 'export finished', gone: false, seconds: 10 }, ctx)).result as { window: number }).window, 9)
  const never = pc(() => ({ programs: [], windows: [] }))
  assert.equal(((await never.actions.wait!.run({ window: null, text: 'export finished', gone: false, seconds: 1 }, ctx)).result as { there: boolean }).there, false)
})

test('nothing of this is a sending step, and none of it is asked as one', async () => {
  const { actions } = pc(() => ({ written: true }))
  assert.deepEqual(['type', 'fill', 'write', 'scroll', 'wait', 'press'].map((a) => actions[a]!.risk), ['D', 'D', 'D', 'D', 'R', 'S'])
  assert.deepEqual((await actions.write!.run({ window: 4, seen: 's', find: null, text: 'x' }, ctx)).result, { written: true })
})
