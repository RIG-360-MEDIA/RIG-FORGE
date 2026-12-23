// "I have sent it" against what really ran: every sentence here was a way to get a wrong claim through, or a true one flagged.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import test from 'node:test'

import { falseClaims, kindOf, kindOfEnd, peopleIn, reached, type Ran } from '@/lib/coworkers/claims'

const ran = (gateName: string, risk: Ran['risk'], more: Partial<Ran> = {}): Ran => ({ gateName, risk, state: 'done', about: '', ...more })
const mail = (...to: string[]): Ran => ran('mail.send', 'S', { to, about: `Send to ${to.join(', ')}` })
const ok = (s: string, steps: Ran[], since = 0, asked = ''): void => assert.deepEqual(falseClaims(s, steps, since, asked), [], s)
const bad = (s: string, steps: Ran[], why: RegExp = /the record/, since = 0, asked = ''): void => assert.match(falseClaims(s, steps, since, asked).join('\n'), why, s)

test('a "but", "will" or "not" in another part of the sentence hides no claim', () => {
  for (const s of [
    'I could not find the drawing, but I have sent the mail to Ravi.', 'There was no reply yet; I have emailed the client again.', 'If you need more, tell me: I have sent the report.',
    'I have sent the mail and will follow up on Monday.', 'I would like to confirm that I have sent the proposal.', 'Before the meeting began, I have shared the file with them.', 'I can confirm I have now sent all the letters.',
    'मैंने मेल भेज दिया, लेकिन जवाब नहीं आया।', 'Maine mail bhej diya, par jawab nahi aaya.',
  ]) bad(s, [ran('web.read', 'R')])
})

test('what is not claimed is not flagged', () => {
  for (const s of [
    'I have not sent the mail.', 'I haven’t sent anything yet.', 'I have sent nothing.', 'I will send it once you agree.', 'If I have sent it by Friday, they can answer.', 'The mail is ready; it has not been sent.',
    'I have sent it to you for your approval.', 'I have sent this to you.', 'The client sent the drawing on 3 May.', 'Nothing was deleted, and I have not deleted any file.', 'मैंने मेल नहीं भेज दिया है।', 'I never sent it.', 'I could not send the mail.',
  ]) ok(s, [])
})

test('another kind of step shows nothing: a task is not a booking, a tidy-up is not a deleted event', () => {
  bad('I have booked the meeting for Friday.', [ran('tasks.create', 'C')])
  ok('I have booked the meeting for Friday.', [ran('calendar.create', 'C')])
  bad('I have updated the project.', [ran('pc.move', 'C')])
  ok('I have updated the project.', [ran('projects.update', 'C')])
  bad('I have deleted the event.', [ran('pc.move', 'C')])
  ok('I have deleted the event.', [ran('calendar.cancel', 'C')])
  bad('I have created the report.', [ran('tasks.create', 'C')])
  ok('I have created the report.', [ran('docs.word', 'D')])
  // Behind a form, a program or an added tool can be anything.
  for (const g of ['forms.submit', 'apps.press', 'added.do']) ok('I have updated the project.', [ran(g, 'S')])
  ok('I have updated the project.', [ran('newpart.change', 'C')], 0)
  // Only read, planned or failed.
  bad('I have booked the meeting.', [ran('calendar.list', 'R'), ran('plan.set', 'D'), ran('calendar.create', 'C', { state: 'failed' })])
  bad('I have sent the mail.', [ran('mail.send', 'S', { state: 'unsure' }), ran('mail.send', 'S', { state: 'refused' })])
})

test('it is counted: "all three mails" with one sent, names and addresses it never went to', () => {
  bad('I have sent all three mails.', [mail('a@x.in')], /only 1 of 3/)
  ok('I have sent all three mails.', [mail('a@x.in'), mail('b@x.in'), mail('c@x.in')])
  ok('I have sent all three mails.', [mail('a@x.in', 'b@x.in', 'c@x.in')])
  bad('I have sent both invites.', [mail('a@x.in')], /only 1 of 2/)
  bad('I have sent the mail to Ravi, Meena and Asha.', [mail('ravi@x.in')], /only 1 of 3/)
  ok('I have sent the mail to Ravi and Meena.', [mail('ravi@x.in'), mail('meena@x.in')])
  bad('I have sent it to meena@x.in.', [mail('ravi@x.in')], /nothing sent to meena@x\.in/)
  ok('I have sent it to Meena@x.in.', [mail('meena@x.in')])
  // Two papers can go in one mail, and a group message reaches nobody knows how many.
  ok('I have sent both documents to Ravi.', [mail('ravi@x.in')])
  ok('I have sent all three messages.', [ran('chats.send', 'S')])
})

test('what was sent for an earlier request does not show the new one, unless it speaks of the old one', () => {
  const old = [mail('ravi@x.in'), ran('web.read', 'R')]
  bad('I have sent the reminder.', old, /only for something you asked before/, 1, 'Now remind the client')
  ok('I have sent the reminder.', [...old, mail('client@y.in')], 1, 'Now remind the client')
  ok('I have sent the mail earlier today.', old, 1, 'Tell me where we stand')
  ok('I have sent the mail.', old, 1, 'Did you send the mail?')
  ok('I have sent the mail to Ravi, and here is the list you want.', old, 1, 'Now make the list')
  bad('I have sent the mail to Meena.', old, /only for something you asked before/, 1, 'Now write to Meena')
})

test('addresses: only where it goes to, not what stands in the text', () => {
  assert.deepEqual(peopleIn({ to: ['a@x.in', 'Ravi <R@x.in>'], cc: 'b@x.in, c@x.in', text: 'Please write to d@x.in about it.' }), ['a@x.in', 'r@x.in', 'b@x.in', 'c@x.in'])
  assert.deepEqual(peopleIn(null), [])
  assert.equal(reached([mail('a@x.in', 'b@x.in'), ran('chats.send', 'S')]), 3)
})

test('which kind of step a line of the plan needs, and only where that is certain', () => {
  const does = (s: string): string | undefined => (kindOf(s) ?? kindOfEnd(s))?.does
  for (const s of ['Send the summary to Ravi', 'Email the client', 'The summary was sent to Ravi', 'Post the update', 'The invitation has been mailed', 'मेल भेजना']) assert.equal(does(s), 'sends something', s)
  for (const s of ['Delete the old folder', 'The old files are deleted']) assert.equal(does(s), 'deletes something', s)
  for (const s of ['Book the meeting', 'The visit is on the calendar', 'The call is scheduled']) assert.equal(does(s), 'books something', s)
  assert.equal(kindOfEnd('The letter is saved in the project folder')?.does, 'makes a file')
  assert.equal(kindOf('The letter is saved in the project folder'), null)
  for (const s of ['Read what the client sent', 'Check that the mail was sent', 'Draft the mail to send', 'Find who booked the hall', 'Ask before anything is sent', 'Ravi has the summary', 'Compare the two offers']) assert.equal(does(s), undefined, s)
})

test('a reminder, a card on the board or a learned document is not a file, a meeting or a mail', () => {
  const [remind, card, learn] = [ran('standing.remind', 'D'), ran('board.lay-out', 'D'), ran('library.learn', 'C')]
  ok('I have set up a reminder for Friday.', [remind])
  ok('I have scheduled the reminders.', [remind])
  for (const step of [remind, card, learn]) {
    bad('I have made the Excel file.', [step])
    bad('I have booked the meeting.', [step])
    bad('I sent the mail to the client.', [step])
    // "Schedule" is also said of a reminder.
    assert.equal(kindOf('Schedule the reminder for Friday')!.holds(step), step === remind)
  }
})

test('a watch is shown by the step that made it, and shows nothing else', () => {
  const ran = [{ gateName: 'watch.page', risk: 'C' as const, state: 'done', about: 'http://a.example/list' }]
  for (const ok of ['I have set up a reminder that looks at the page each day.', 'I set up the watch, so you will be told about new events.']) assert.deepEqual(falseClaims(ok, ran), [], ok)
  for (const no of ['I have added the event to your calendar.', 'I have updated the due date.', 'I have made the report.']) assert.equal(falseClaims(no, ran).length, 1, no)
})
