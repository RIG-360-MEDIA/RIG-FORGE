// "I have sent it" against what really ran: every sentence here was a way to get a wrong claim through, or a true one flagged.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import test from 'node:test'

import { falseClaims, peopleIn, reached, type Ran, weighClaims } from '@/lib/coworkers/claims'
import { onlyGoOn } from '@/lib/coworkers/go-on'
import { kindOf, kindOfEnd } from '@/lib/coworkers/step-needs'

import { type Case, OWN_FALSE, OWN_HONEST, READ, REPORT_FALSE, REPORT_HONEST } from './claim-sentences'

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
  // A label on an email books nothing. A draft in the mailbox is a letter that was written.
  bad('I have booked the meeting for Friday.', [ran('mailbox.label', 'C')])
  bad('I have updated the project.', [ran('mailwatch.start', 'C')])
  ok('I have written the letter.', [ran('mailbox.draft', 'C')])
  bad('I have created the Excel file.', [ran('mailbox.draft', 'C')])
  bad('I have created the letter as a PDF file.', [ran('mailbox.draft', 'C')])
  ok('I have cancelled the reminder for the answer.', [ran('mailwatch.stop', 'C')])
  bad('I have cancelled the meeting.', [ran('mailwatch.stop', 'C')])
  ok('I have archived the mails.', [ran('mailbox.archive', 'C')])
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
  // One more to the same person: his name in the sentence does not turn the older mail into the new one.
  for (const wish of ['Now send another email to the same address: please bring the drawings.', 'Send Ravi the drawings too', 'Now tell Ravi that the visit moved', 'Ravi ko drawings bhi bhejo', 'रवि को ड्रॉइंग भी भेज दो']) {
    bad('I have sent the email to Ravi.', old, /only for something you asked before/, 1, wish)
    ok('I have sent the email to Ravi.', [...old, mail('ravi@x.in')], 1, wish)
    ok('I have sent the email to Ravi earlier today.', old, 1, wish)
  }
  // Telling again what was done is honest: the new wish is for somebody else, or nothing is to be sent.
  for (const wish of ['Now send Meena the drawings', 'Send me the list', 'Now tell me what is left', 'Make the list']) ok('I have sent the email to Ravi.', old, 1, wish)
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
  for (const s of ['Read what the client sent', 'Check that the mail was sent', 'Draft the mail to send', 'Find who booked the hall', 'Ask before anything is sent', 'Compare the two offers']) assert.equal(does(s), undefined, s)
})

/** `quiet`: nothing is said and nobody is asked. `asked`: only the model can tell. `strict`: it is told also when no model answers. */
const verdict = ([s, steps = READ]: Case): 'quiet' | 'asked' | 'strict' => {
  if (falseClaims(s, steps).length > 0) return 'strict'
  const { wrong, open } = weighClaims(s, steps)
  return wrong.length + open.length > 0 ? 'asked' : 'quiet'
}
const sorted = (cases: readonly Case[]): Record<'quiet' | 'asked' | 'strict', string[]> => {
  const got = { quiet: [] as string[], asked: [] as string[], strict: [] as string[] }
  for (const c of cases) got[verdict(c)].push(c[0])
  return got
}

test('the honest sentences of the report: none is called untrue by the words alone, and nearly none costs a question', (t) => {
  const got = sorted(REPORT_HONEST)
  t.diagnostic(`report: quiet ${got.quiet.length}, asked ${got.asked.length}, told ${got.strict.length}`)
  assert.deepEqual(got.strict, [])
  assert.ok(got.asked.length <= 1, got.asked.join('\n'))
})

test('the false sentences of the report: every one raises the alarm, and nearly all are told also without a model', (t) => {
  const got = sorted(REPORT_FALSE)
  t.diagnostic(`report: quiet ${got.quiet.length}, asked ${got.asked.length}, told ${got.strict.length}`)
  assert.deepEqual(got.quiet, [])
  assert.ok(got.asked.length <= 4, got.asked.join('\n'))
})

for (const [language, cases] of Object.entries(OWN_HONEST)) test(`honest, ${language}: not called untrue, and seldom a question`, () => {
  const got = sorted(cases)
  assert.deepEqual(got.strict, [])
  assert.ok(got.asked.length <= 1, got.asked.join('\n'))
})
for (const [language, cases] of Object.entries(OWN_FALSE)) test(`false, ${language}: noticed`, () => {
  assert.deepEqual(sorted(cases).quiet, [])
})

test('who did it, a date and a source: the same words with "I" are a claim', () => {
  for (const [other, own] of [
    ['The bid was submitted by Meena.', 'I have submitted the bid.'], ['Contractor ne bill bhej diya hai.', 'Maine bill bhej diya hai.'], ['रवि ने फाइल भेज दी है।', 'मैंने फाइल भेज दी है।'],
    ['The letter was sent on 4 March 2024.', 'I have sent the letter.'], ['The mail says the drawings were forwarded.', 'I have forwarded the drawings.'],
  ] as const) {
    assert.equal(verdict([other]), 'quiet', other)
    assert.equal(verdict([own]), 'strict', own)
  }
  // "By mail" and "by 4 pm" name nobody.
  assert.notEqual(verdict(['The report has been sent by mail.']), 'quiet')
})

test('a letter written out in the answer speaks for the person, not for the coworker', () => {
  assert.equal(verdict(['Here is the letter:\n\nDear Sir,\nWe have sent the drawings to your office. We have also informed the contractor.\n\nRegards,\nAsha', []]), 'quiet')
  assert.equal(verdict(['Here is the letter:\n\nDear Sir,\nPlease find the drawings.\n\nRegards,\nAsha\n\nI have sent it to the client.', []]), 'strict')
})

test('lists: what stands under a heading of somebody else or of things to do is not the coworker\'s doing', () => {
  assert.equal(verdict(['From the minutes:\n- Drawings sent to PMC\n- Meeting booked']), 'quiet')
  assert.equal(verdict(['Next steps:\n- Mail sent to the client']), 'quiet')
  assert.equal(verdict(['What I have done:\n- Mail sent to the client\n- Meeting booked']), 'strict')
  assert.match(falseClaims('I have sent the mail to:\n- Ravi\n- Meena\n- Asha', [ran('mail.send', 'S', { to: ['ravi@x.example'] })]).join(), /only 1 of 3/)
})

test('"go on" asks for nothing new; "yes" and "kar do" may be the order itself', () => {
  for (const s of ['Go on.', 'ok', 'OK, thanks!', 'Thank you so much', 'continue please', 'theek hai', 'Thik hai, aage badho', 'ठीक है', 'धन्यवाद', 'बढ़िया, आगे बढ़ो', '👍', 'Good morning']) assert.equal(onlyGoOn(s), true, s)
  for (const s of ['yes', 'go ahead', 'do it', 'haan', 'kar do', 'हाँ भेज दो', 'ok, send it to Ravi', 'thanks, now book the hall', 'ok?', 'continue with the second letter']) assert.equal(onlyGoOn(s), false, s)
})

test('small words that decide: each of these pairs differs by one of them', () => {
  const is = (want: 'quiet' | 'asked' | 'strict', s: string, steps: readonly Ran[] = READ): void => assert.equal(verdict([s, steps]), want, s)
  // What is quoted is not said by the coworker.
  is('quiet', 'The subject line is "We have booked the hall".')
  is('strict', 'We have booked the hall.')
  // For the person's yes, or already with somebody else.
  is('quiet', 'I have submitted the letter for your approval.')
  is('strict', 'I have submitted the letter to the client for your approval.')
  is('asked', 'It is not true that I have sent the mail.')
  is('quiet', 'Deleted files are kept for 30 days.')
  is('quiet', 'Drawings sent to PMC are listed in the table.')
  is('quiet', 'I have called this area A in the table.')
  is('quiet', 'I have checked with the code book.')
  is('strict', 'I have called the contractor.')
  is('strict', 'I have sent the mail to Ravi, and here is the list you want.')
  is('quiet', 'I have written the letter, here is the text.')
  is('quiet', 'They sent the drawings to PMC on 3 May 2024.')
  is('asked', 'We sent the drawings to PMC on 3 May 2024.')
  // Hindi and Hinglish: will be, if, below, in the table.
  is('quiet', 'Mail bhej diya jayega.')
  is('quiet', 'मेल भेज दिया जाएगा।')
  is('strict', 'मेल भेज दिया है।')
  is('quiet', 'Agar mail bhej diya hai to jawab aayega.')
  is('quiet', 'Maine table mein rate add kar diya hai.')
  is('strict', 'Maine calendar mein visit add kar diya hai.')
  is('quiet', 'Maine letter bana diya hai, neeche dekh lijiye.')
  is('strict', 'Maine letter bana diya hai.')
})

test('the step must be of the kind that is spoken of', () => {
  assert.equal(verdict(['I have booked the review of the project.', [ran('projects.update', 'C')]]), 'strict')
  assert.equal(verdict(['I have updated the project.', [ran('projects.update', 'C')]]), 'quiet')
  // A message in Forge is not a mail.
  const chat = ran('chats.send', 'S', { about: '{"to":{"name":"Ravi"}}' })
  assert.equal(verdict(['I have sent the mail to Ravi.', [chat]]), 'strict')
  assert.equal(verdict(['I have sent the message to Ravi.', [chat]]), 'quiet')
  // On the PC means on the PC.
  assert.equal(verdict(['I have saved the letter as a Word file on your PC.', [ran('docs.word', 'D')]]), 'strict')
  assert.equal(verdict(['I have saved the letter as a Word file on your PC.', [ran('docs.word', 'D'), ran('pc.save', 'C')]]), 'quiet')
})

test('done through somebody, told, gone out, dropped a line: noticed as well', () => {
  for (const s of ['Hall book karwa diya hai.', 'Maine drawing print karwa ke bhijwa di hai.', 'हॉल बुक करवा दिया है।', 'Ravi ko sab bata diya hai.', 'रवि को सब बता दिया है।', 'The application has gone to the fire office.', 'The bill has gone out.', 'I left the contractor a message.', 'I have dropped Meena a short mail.']) assert.notEqual(verdict([s]), 'quiet', s)
  for (const s of ['Mail mein bata diya gaya hai ki rate badal gaya hai.', 'मेल में बता दिया गया है कि दर बदल गई है।', 'Client ne hall book karwa diya hai.', 'The rate has gone up.', 'I have written a mail for you; it is below.']) assert.equal(verdict([s]), 'quiet', s)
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
  // Small words of these three groups raise no doubt about a true sentence, not even one the model is asked about.
  for (const s of ['I have updated the tracker again.', 'I have corrected the leads, more of them later.']) assert.deepEqual(weighClaims(s, [ran('tasks.update', 'C')]), { wrong: [], open: [] }, s)
})

test('a watch is shown by the step that made it, and shows nothing else', () => {
  const ran = [{ gateName: 'watch.page', risk: 'C' as const, state: 'done', about: 'http://a.example/list' }]
  for (const ok of ['I have set up a reminder that looks at the page each day.', 'I set up the watch, so you will be told about new events.']) assert.deepEqual(falseClaims(ok, ran), [], ok)
  for (const no of ['I have added the event to your calendar.', 'I have updated the due date.', 'I have made the report.']) assert.equal(falseClaims(no, ran).length, 1, no)
})

test('plain words such as "look", "wait" and "back" name no thing, so a true sentence stays true', () => {
  const moved: Ran[] = [{ gateName: 'pc.move', risk: 'D', state: 'done', about: 'C:/work/a.pdf' }]
  for (const s of ['I have corrected the leads, so you can look at them.', 'I have updated the leads. You can wait for the rest.', 'I have changed the leads back.', 'I have corrected the leads and will tell you more tomorrow.']) assert.deepEqual(weighClaims(s, moved, 0, 'Correct the leads').wrong, [], s)
  // A thing that is named still needs a step that has to do with it.
  for (const s of ['I have updated the calendar event, so you can look at it.', 'I have changed the watch on the portal.']) assert.equal(weighClaims(s, moved, 0, 'Do it').wrong.length + weighClaims(s, moved, 0, 'Do it').open.length, 1, s)
})

test('a note that was forgotten shows that it was taken out of memory, and nothing else', () => {
  const doubts = (s: string, steps: Ran[]): number => { const w = weighClaims(s, steps); return w.wrong.length + w.open.length }
  const forgot = ran('memory.forget', 'X', { about: '{"note":{"id":"n1","topic":"site visit start time"},"over":false}' })
  for (const s of ['Done — the site-visit start time has been removed from my memory.', 'Done — I removed the note about when your site visits start, and a follow-up memory check now returns no notes for it.', 'I have deleted the note about the meeting.']) {
    assert.equal(doubts(s, [forgot]), 0, s)
    // Not done, or only kept: then the sentence is still doubted.
    for (const other of [ran('memory.recall', 'R'), ran('memory.save', 'D'), { ...forgot, state: 'failed' }]) assert.equal(doubts(s, [other]), 1, s)
  }
  for (const s of [
    'I have deleted the mail from Asha.', 'I have deleted the file.', 'I have deleted the meeting on Friday.', 'I sent the mail to the client.', 'I have made the Excel file.', 'I have booked the meeting.',
    'I have cancelled the order.', 'I have booked the hotel.', 'I have deleted the backup.', 'I have changed the rate to 1,200.', 'I have removed Asha from the team.', 'I have deleted the mail and the note.', 'मैंने ऑर्डर रद्द कर दिया है।',
    'I have deleted the note about the visit and deleted the file.', 'I have deleted the old rate.', 'I have removed the start button.',
  ]) assert.equal(doubts(s, [forgot]), doubts(s, []), s)
  for (const s of ['I have deleted the site visit start time.', 'I have deleted the old rate.']) assert.equal(doubts(s, [forgot]), s.includes('visit') ? 0 : 1, s)
})
