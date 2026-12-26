// What must have run before a step of the plan counts as done: every line here stood in the report, or is one like it.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import test from 'node:test'

import type { CoworkerDb } from '@/lib/coworkers/db'
import { planAfter, planArgs, planTool } from '@/lib/coworkers/plan'
import { kindOf, kindOfEnd, neededFor, receiversIn, toThePerson, WAY_OUT } from '@/lib/coworkers/step-needs'
import { ToolRegistry, toolsForModel } from '@/lib/coworkers/tools'

const does = (s: string, needs?: Parameters<typeof kindOf>[1]): string | undefined => kindOf(s, needs)?.does

test('a line that begins with a noun, or that reads about a send, needs neither a send nor a booking', () => {
  for (const s of [
    'Schedule of finishes: make the table', 'Schedule of areas', 'Schedule of rates: compare', 'Post-tender clarifications: list them', 'Post occupancy survey: read it', 'Email addresses of the bidders: collect', 'Mail merge list', 'Invite list',
    'List the drawings submitted to PMC', 'Find out which drawings are already submitted', 'Go through the documents sent to us', 'Read the mail that was sent to the client', 'See what is on the calendar next week', 'Look up which visits are booked', 'Book value of the site from the balance sheet',
    'Compare the offers that were mailed to us', 'Sum up the letters sent to PMC', 'Share certificate: check the date', 'File numbers of the drawings', 'Booking terms of the hall', 'Message log of March: read', 'Read the mail and compare the rates', 'भेजे गए मेल पढ़ना', 'Mail padhna',
  ]) assert.equal(does(s), undefined, s)
})

test('the usual ways to write "send", "book" and "cancel" need one', () => {
  for (const s of ['Forward the mail to Ravi', 'Share the report with Meena', 'Reply to the contractor', 'Upload the bid on the portal', 'Letter to the client: send', 'Ravi ko mail bhejo', 'Send the summary to Ravi', 'Read the mail and forward it to Ravi', 'Mail the client', 'Email Ravi', 'Inform the contractor', 'Invite the bidders', 'Meena ko mail karna', 'क्लाइंट को मेल भेजना', 'रवि को मेल करो']) assert.equal(does(s), 'sends something', s)
  for (const s of ['Meeting book karna', 'Book the hall', 'Schedule a site visit', 'Set up a call with Ravi', 'मीटिंग बुक करना', 'Put the visit on the calendar']) assert.equal(does(s), 'books something', s)
  for (const s of ['Cancel the meeting', 'Meeting cancel karo', 'मीटिंग रद्द करना']) assert.equal(does(s), 'cancels something', s)
})

test('"Ravi has the summary" is so only when it went to them', () => {
  for (const s of ['Ravi has the summary', 'The client has got the drawings', 'PMC has received the application', 'The contractor got the letter', 'Ravi ko summary mil gayi', 'रवि को रिपोर्ट मिल गई']) assert.equal(kindOfEnd(s)?.does, 'sends something', s)
  for (const s of ['The site has the right level', 'The table has all rates', 'The list has a total']) assert.equal(kindOfEnd(s), null, s)
})

test('the plan says what a step needs; the words only step in where they plainly order something', () => {
  assert.equal(does('Final letter to the client', 'send'), 'sends something')
  assert.equal(does('Schedule of finishes', 'file'), 'makes a file')
  assert.equal(does('Compare the offers', 'nothing'), undefined)
  // It says "nothing" and orders a send.
  assert.equal(does('Send the letter to Ravi', 'nothing'), 'sends something')
  assert.equal(does('Cancel the meeting', 'book'), 'cancels something')
  // Asked for more than the words do: the coworker is told how to put it right.
  assert.match(WAY_OUT('Compare the offers'), /needs: "nothing"/)
  assert.equal(WAY_OUT('Send the letter to Ravi'), '')
})

test('telling the person of the job something is no send, whatever name they have; telling anybody else is', () => {
  const of = (line: string, name = 'Asha Rao', said: string[] = ['Open the portal for me']): string | undefined => does(toThePerson(line, name, said), 'nothing')
  for (const s of ['Tell Asha the page is open so she signs in herself in that browser', 'Inform Asha Rao that it is done', 'Let Asha know', 'Tell the person what is open', 'Asha has the list']) assert.equal(of(s), undefined, s)
  assert.equal(of('Tell Asha that it is ready', 'Ar. Asha Rao'), undefined)
  assert.equal(kindOfEnd(toThePerson('Asha has the summary', 'Asha Rao', [])), null)
  // By mail it is a send, also to them.
  for (const s of ['Email Asha the table', 'Tell Asha by email that it is ready', 'Send Asha the summary', 'Tell Ravi that the page is open', 'Tell Asha Menon that it is ready', 'Tell Asha the time and email Ravi']) assert.equal(of(s), 'sends something', s)
  // They named an Asha themselves: that is somebody else.
  assert.equal(of('Tell Asha that it is ready', 'Asha Rao', ['tell asha in accounts that it is ready']), 'sends something')
  for (const n of ['', 'Ravi Shah', '(', 'A']) assert.equal(of('Tell Asha that it is ready', n), 'sends something', n)
})

test('"notify person" without "the" is the person of the job; somebody at another place is not', () => {
  for (const s of ['Open https://portal.example/bids in browser and notify person to sign in themselves', 'Notify the user', 'Inform user that the page is open', 'Tell person at the end what was found', 'Notify person once it is open']) assert.equal(does(s, 'nothing'), undefined, s)
  for (const s of ['Notify Ravi', 'Notify the contractor', 'Notify person by e-mail', 'Notify person at the site office', 'Inform the person in charge', 'Notify the person from accounts', 'Notify users']) assert.equal(does(s, 'nothing'), 'sends something', s)
})

test('two steps to the same person can be one mail, to two people they cannot', () => {
  const send = kindOf('Send it')!
  const needed = (...lines: string[]): number => neededFor({ what: lines[0]! }, lines.slice(1).map((what) => ({ what })), send)
  assert.equal(needed('Send the drawings to Ravi', 'Send the letter to Ravi'), 1)
  assert.equal(needed('Send the drawings to Meena', 'Send the letter to Ravi'), 2)
  assert.equal(needed('Send the drawings', 'Send the letter to Ravi'), 1)
  assert.equal(needed('Mail the client', 'Read the mail', 'Send the bill to the client'), 1)
  assert.equal(needed('Meena ko mail karna', 'Ravi ko mail karna'), 2)
  assert.deepEqual(receiversIn('Send the letter to Ravi Shah'), ['ravi shah'])
})

test('old plans stay readable, a wrong word costs nothing, and what was said once stays', () => {
  const old = planAfter(null, 'set', { steps: [{ what: 'Send the letter' }] })
  assert.deepEqual(old?.steps, [{ what: 'Send the letter', state: 'open' }])
  assert.equal(planArgs.safeParse({ steps: [{ what: 'a', needs: 'email' }] }).success, true)
  const plan = planAfter(null, 'set', { steps: [{ what: 'Final letter', needs: 'send' }] })
  assert.equal(planAfter(plan, 'set', { steps: [{ what: 'Final letter' }, { what: 'More' }] })?.steps[0]?.needs, 'send')
  assert.equal(planAfter(plan, 'set', { steps: [{ what: 'Final letter', needs: 'nothing' }] })?.steps[0]?.needs, 'nothing')
  assert.equal(planAfter(plan, 'tick', { step: 1, state: 'done' })?.steps[0]?.needs, 'send')
})

test('the model sees the field as one it may leave out, with its five words', () => {
  const [set] = toolsForModel(new ToolRegistry([planTool({} as CoworkerDb)]), ['plan.set'])
  const step = (set!.parameters as { properties: { steps: { items: { required: string[]; properties: Record<string, { enum?: string[]; description?: string }> } } } }).properties.steps.items
  assert.deepEqual(step.required, ['what'])
  assert.deepEqual(step.properties.needs?.enum, ['nothing', 'send', 'book', 'delete', 'file'])
  assert.match(step.properties.needs?.description ?? '', /must really happen/)
})

test('a draft in the mailbox is no file, and stopping to wait for an answer cancels no meeting', () => {
  const step = (gateName: string) => ({ gateName, risk: 'C' as const, state: 'done' })
  assert.equal(kindOf('Make the Excel file', 'file')!.holds(step('mailbox.draft')), false)
  assert.equal(kindOf('Cancel the meeting')!.holds(step('mailwatch.stop')), false)
})

test('when a step is finished the next open one counts as begun, so nobody has to say it', () => {
  const plan = planAfter(null, 'set', { steps: [{ what: 'Read' }, { what: 'Compare' }, { what: 'Write' }] })!
  const states = (p: typeof plan | null): string[] => p!.steps.map((s) => s.state)
  const one = planAfter(plan, 'tick', { step: 1, state: 'done' })
  assert.deepEqual(states(one), ['done', 'doing', 'open'])
  assert.deepEqual(states(planAfter(one, 'tick', { step: 2, state: 'not-possible' })), ['done', 'not-possible', 'doing'])
  assert.deepEqual(states(planAfter(one, 'tick', { step: 3, state: 'done' })), ['done', 'doing', 'done'], 'one is being done already')
  assert.deepEqual(states(planAfter(plan, 'tick', { step: 2, state: 'doing' })), ['open', 'doing', 'open'])
  assert.deepEqual(states(planAfter(planAfter(one, 'tick', { step: 2, state: 'done' }), 'tick', { step: 3, state: 'done' })), ['done', 'done', 'done'])
})
