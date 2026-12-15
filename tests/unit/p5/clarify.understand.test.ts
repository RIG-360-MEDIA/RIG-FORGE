// Plan ST5.05: clarify v2 inside the chat's query planning, only with RAG_CLARIFY_V2 on.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { planDocumentQuery, previousSearchFrom, type DocumentQueryPlan, type PreviousSearch } from '../../../lib/rag/understand'

const available = { bylaws: true, nas: true }
const statesWithBylaws = async () => ['Uttar Pradesh', 'Uttarakhand']
const scope = 'scope-under-test'

function withFlag<T>(on: boolean, fn: () => Promise<T>): Promise<T> {
  const before = process.env.RAG_CLARIFY_V2
  process.env.RAG_CLARIFY_V2 = on ? 'true' : 'false'
  return fn().finally(() => { if (before === undefined) delete process.env.RAG_CLARIFY_V2; else process.env.RAG_CLARIFY_V2 = before })
}
const plan = (content: string, previous: PreviousSearch | null) =>
  planDocumentQuery({ content, previous, available, statesWithBylaws, clarifyScope: scope })
const stored = (p: DocumentQueryPlan): PreviousSearch => {
  assert.ok(p.kind !== 'none')
  const prev = previousSearchFrom([{ name: 'bylaws_search', args: JSON.parse(JSON.stringify(p.toolArgs)) }])
  assert.ok(prev)
  return prev
}

test('clarify v2 off: the existing single question naming every missing part is unchanged', async () => {
  const p = await withFlag(false, () => plan('What is the FAR for a residential plot?', null))
  assert.equal(p.kind, 'reply')
  assert.match(p.kind === 'reply' ? p.text : '', /which state or city the plot is in and the plot area/)
  assert.equal(p.kind === 'reply' ? p.toolArgs.clarify : 'x', undefined)
})

test('clarify v2 on: one question at a time, never re-asked, then the search with every detail', async () => {
  await withFlag(true, async () => {
    const t1 = await plan('What is the FAR for a residential plot?', null)
    assert.equal(t1.kind, 'reply')
    const q1 = t1.kind === 'reply' ? t1.text : ''
    assert.equal(q1.split('?').length - 1, 1, q1)
    assert.match(q1, /state or city/)
    const t2 = await plan('Dehradun', stored(t1))
    assert.equal(t2.kind, 'reply')
    assert.match(t2.kind === 'reply' ? t2.text : '', /plot area/)
    assert.doesNotMatch(t2.kind === 'reply' ? t2.text : '', /state or city/)
    const t3 = await plan('200 sq m', stored(t2))
    assert.equal(t3.kind, 'search', JSON.stringify(t3))
    if (t3.kind !== 'search') return
    assert.equal(t3.state, 'Uttarakhand')
    assert.match(t3.query, /200/)
    assert.match(t3.query, /residential/i)
  })
})

test('clarify v2 on: "show all cases" as the reply to a question searches for every case', async () => {
  await withFlag(true, async () => {
    const t1 = await plan('What is the FAR for a residential plot in Dehradun?', null)
    assert.equal(t1.kind, 'reply')
    const t2 = await plan('show all cases', stored(t1))
    assert.equal(t2.kind, 'search', JSON.stringify(t2))
    if (t2.kind !== 'search') return
    assert.match(t2.question, /Show all cases\./)
    assert.equal(t2.state, 'Uttarakhand')
  })
})

test('clarify v2 on, no scope: the existing path runs (nothing stored without a scope)', async () => {
  await withFlag(true, async () => {
    const p = await planDocumentQuery({ content: 'What is the FAR for a residential plot?', previous: null, available, statesWithBylaws })
    assert.equal(p.kind, 'reply')
    assert.equal(p.kind === 'reply' ? p.toolArgs.clarify : 'x', undefined)
  })
})
