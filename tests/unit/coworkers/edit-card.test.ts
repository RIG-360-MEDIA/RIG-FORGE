// What may be changed on a card, held against the real tools: every changed card must still be one the tool takes.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { EDITABLE, editableIn } from '../../../lib/coworkers/edit-card'
import { forgeTools } from '../../../lib/coworkers/tools-forge'
import { googleTools } from '../../../lib/coworkers/tools-google'
import { socialTools } from '../../../lib/coworkers/tools-social'
import type { ActionDef, ToolDef } from '../../../lib/coworkers/tools'

const none = {} as never
const defs = [...forgeTools(none, none), ...googleTools(none, none, none), ...socialTools(none)] as ToolDef[]
const find = (name: string): ActionDef<unknown> => { const [id, action] = name.split('.') as [string, string]; return defs.find((d) => d.id === id && action in d.actions)?.actions[action] as unknown as ActionDef<unknown> }
const account = { id: 'a1', name: 'Firm page' }
const CARDS: Record<string, Record<string, unknown>> = {
  'mail.send': { to: ['ravi@dealer.example'], cc: [], subject: 'Tiles', text: 'Dear Ravi', files: [], replyTo: null },
  'mailbox.draft': { draft: null, to: ['ravi@dealer.example'], cc: [], subject: 'Tiles', text: 'Dear Ravi', files: [], replyTo: null },
  'chats.send': { to: { kind: 'person', id: 'u1', name: 'Ravi' }, text: 'Hello' },
  'social.publish': { account, text: 'We are open', link: null, picture: null },
  'social.reply': { account, post: { id: 'p1', text: 'We are open' }, comment: { id: 'c1', text: 'Nice' }, text: 'Thank you' },
}

test('each kind of card that can be changed is a real tool that sends or writes words, and still fits it after a change', () => {
  assert.deepEqual(Object.keys(CARDS).sort(), Object.keys(EDITABLE).sort())
  for (const [name, e] of Object.entries(EDITABLE)) {
    const def = find(name)
    assert.ok(def, `${name} is gone`)
    assert.ok(['C', 'S'].includes(def.risk), name)
    assert.deepEqual([def.passing, def.passingAfterNo, def.recheck], [undefined, undefined, undefined], `${name}: a changed card would need more`)
    const start = CARDS[name]!
    assert.equal(def.args.safeParse(start).success, true, `${name}: ${JSON.stringify(def.args.safeParse(start).error?.issues)}`)
    const [id, action] = name.split('.') as [string, string]
    assert.deepEqual(editableIn(id, action, start).sort(), Object.keys(e.words).sort())
    for (const [k, w] of Object.entries(e.words)) {
      for (const text of ['x'.repeat(w.max), w.min === 0 ? '' : 'y', 'Two lines'.replace(' ', w.line ? ' ' : '\n')]) {
        const next = { ...start, [k]: text }
        assert.equal(def.args.safeParse(next).success, true, `${name}.${k} with ${text.length} letters`)
        // To whom it goes may not move, and the line on the card must be the tool's own.
        assert.deepEqual([def.outgoing?.(next as never)?.filter((o) => o.kind === 'address'), def.toWhom?.(next as never), def.outsideFirm?.(next as never)], [def.outgoing?.(start as never)?.filter((o) => o.kind === 'address'), def.toWhom?.(start as never), def.outsideFirm?.(start as never)])
        assert.equal(e.summary?.(next) ?? def.summary(start as never), def.summary(next as never), `${name}: the line on the card`)
      }
      assert.equal(def.args.safeParse({ ...start, [k]: 'x'.repeat(w.max + 1) }).success, false, `${name}.${k}: the limits differ`)
    }
  }
})

test('to whom it goes is never offered, and an answer keeps its subject', () => {
  const reply = { ...CARDS['mail.send'], replyTo: { id: 'm1', subject: 'Tiles' } }
  assert.deepEqual(editableIn('mail', 'send', reply), ['text'])
  assert.deepEqual(editableIn('mailbox', 'draft', { ...CARDS['mailbox.draft'], replyTo: { id: 'm1', subject: 'Tiles' } }), ['text'])
  for (const [tool, action] of [['mailbox', 'send'], ['files', 'delete'], ['forms', 'submit'], ['mail', 'read'], ['constructor', 'name']] as const) assert.deepEqual(editableIn(tool, action, { text: 'x' }), [])
  for (const bad of [null, 'text', 3, { text: 4 }]) assert.deepEqual(editableIn('mail', 'send', bad), [])
})
