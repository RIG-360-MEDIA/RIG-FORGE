import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { namesForPeople } from '../../../lib/coworkers/own-names'

const TOOLS = [{ gateName: 'forms.look', title: 'Web forms' }, { gateName: 'site.send', title: 'Own browser' }]
const said = (text: string): string => namesForPeople(text, TOOLS)

test('a person reads what our tools are called for people, not what they are called inside', () => {
  assert.equal(said('The `forms__look` tool was not connected.'), 'The Web forms tool was not connected.')
  assert.equal(said('I used site__send, then site.send.'), 'I used Own browser, then Own browser.')
  assert.equal(said('forms__fill_all did not work'), 'Web forms did not work', 'also one that was closed later')
})

test('what is not ours stays letter for letter', () => {
  for (const t of ['See site.com and forms.look.example', 'forms.pdf is attached', 'mail__box is their name', 'write to site.send@example.com', 'https://a.example/site.send/x', '`code` stays', 'the site.look of it']) assert.equal(said(t), t)
})
