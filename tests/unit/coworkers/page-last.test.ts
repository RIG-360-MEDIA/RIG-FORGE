// The small rules behind the last parts of the page: the line in the list, quick replies, what a question may show, and
// what fills the model.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { fillOf, sumOf } from '../../../lib/coworkers/fill'
import { momentNote, storeParts } from '../../../lib/coworkers/memory-moment'
import { repliesOf } from '../../../lib/coworkers/replies'
import { wanted } from '../../../lib/coworkers/shows'
import { nextLine } from '../../../lib/coworkers/stand'
import { answerFor } from '../../../lib/coworkers/tools-person'
import { finishTool } from '../../../lib/coworkers/words'

/** Endings as coworkers write them, each with the line a person picked for the list before the program was asked. */
const ENDINGS: ReadonlyArray<readonly [string, string]> = [
  ['I read the tender and both price lists. The two lists give different rates for steel.\n\nWhich rate shall I use for steel, this year or last year?', 'Which rate shall I use for steel, this year or last year?'],
  ['The letter to the supplier is ready as a draft.\n\nIt asks for a price for 12 fire doors, 900 x 2100 mm, with delivery to the site.', 'It asks for a price for 12 fire doors, 900 x 2100 mm, with delivery to the site.'],
  ['Sharma & Sons are the cheapest at Rs. 4,850 per door.\n\n| Maker | Price |\n|---|---|\n| Sharma & Sons | 4,850 |\n| Rao Doors | 5,200 |', 'Sharma & Sons are the cheapest at Rs. 4,850 per door.'],
  ['Done. The meeting with M/s. Rao Builders is moved to Friday 26 December at 11:00.', 'The meeting with M/s. Rao Builders is moved to Friday 26 December at 11:00.'],
  ['I could not open the page of the city office. It asks for a sign-in, and I do not have one. Can you sign in and tell me when it is done?', 'Can you sign in and tell me when it is done?'],
  ['The setback at the front must be 3 m (Bylaw 7.2, table 4). Your drawing shows 2.4 m, so it does not comply.', 'Your drawing shows 2.4 m, so it does not comply.'],
  ['Here is the summary you asked for:\n\n- The bid closes on 9 January 2027\n- The deposit is 2% of the bid\n- Two references are needed\n\nThe deposit form is missing from the papers.', 'The deposit form is missing from the papers.'],
  ['Maine teeno drawings dekh li hain. Do mein stair ki width alag hai. Kaunsi drawing sahi hai?', 'Kaunsi drawing sahi hai?'],
  ['मैंने टेंडर पढ़ लिया है। आख़िरी तारीख 9 जनवरी है। जमा राशि का फ़ॉर्म नहीं मिला।', 'जमा राशि का फ़ॉर्म नहीं मिला।'],
  ['The report is saved as "Site visit 12.docx". It has 6 pages and 14 photos.\n\nLet me know if you would like any changes.', 'The report is saved as "Site visit 12.docx".'],
  ['The email has been sent to the 4 suppliers.\n\nNot done:\n- The fifth supplier has no address in your contacts', 'The email has been sent to the 4 suppliers.'],
  ['I found 3 tenders that fit.\n\n1. School building, Nagpur\n2. Bus stand, Akola\n3. Library, Wardha\n\nShall I read the papers of the first one in full?', 'Shall I read the papers of the first one in full?'],
  ['All tasks of the lobby are finished except the ceiling. The ceiling waits for the lights, which come on 4 January.', 'The ceiling waits for the lights, which come on 4 January.'],
  ['**Total: Rs. 12,40,000**\n\nThis is 8% above last year. Most of it comes from the price of glass.', 'Most of it comes from the price of glass.'],
  ['The price in the offer is for doors without frames. With frames it is Rs. 6,100 each. Do you want an offer with frames?\n\nI can ask for it today.', 'I can ask for it today.'],
  ['I compared the two contracts. They are the same except for clause 9 (payment in 45 days instead of 30).', 'They are the same except for clause 9 (payment in 45 days instead of 30).'],
  ['The file is not readable: it is locked with a password. Please save it again without one and add it here.', 'Please save it again without one and add it here.'],
  ['The plan is updated in the project. I moved "Order the tiles" to Monday, because the shop is closed until then.', 'I moved "Order the tiles" to Monday, because the shop is closed until then.'],
  ['Nothing new since yesterday.', 'Nothing new since yesterday.'],
  ['The form is filled in up to page 3. Page 4 asks for the PAN of the firm, which only you may type.\n\nPlease type it on the page itself and press Save there.', 'Please type it on the page itself and press Save there.'],
  ['Kal ka reminder laga diya hai, subah 9 baje.\n\nAur kuch chahiye to batana.', 'Kal ka reminder laga diya hai, subah 9 baje.'],
  ['The area of the site is 412.5 sq. m. The ground cover allowed is 60%, so you can build on 247.5 sq. m.', 'The ground cover allowed is 60%, so you can build on 247.5 sq. m.'],
  ['The drawing has two mistakes:\n\n- Door D4 opens into the stair\n- Window W2 has no size\n\nI marked both on a copy, "Ground floor, marked.pdf".', 'I marked both on a copy, "Ground floor, marked.pdf".'],
  ['I stopped before sending: the address in the letter is not the one in your contacts. Which one is right?', 'Which one is right?'],
  ['The three offers are in one table now, "Offers.xlsx". Rao Doors is the only one that delivers before 10 January.\n\nI hope this helps!', 'Rao Doors is the only one that delivers before 10 January.'],
  ['The city changed the fee on 1 December. It is now Rs. 85 per sq. m, before it was Rs. 70. Source: the notice of 28 November, page 2.', 'It is now Rs. 85 per sq. m, before it was Rs. 70.'],
  ['The invoice is right. Quantity, rate and tax all fit the order.\n\nForge\'s check: 1 file was not opened.', 'Quantity, rate and tax all fit the order.'],
  ['Is this the client in Pune or the one in Nashik? Both have a project called "Lake House".', 'Is this the client in Pune or the one in Nashik?'],
  ['I wrote the minutes of the meeting. Three people have something to do: Meera, Ravi and Asha. Each has a task in Forge with its date.', 'Each has a task in Forge with its date.'],
  ['The steel for the roof weighs about 4.2 t.\n\nNot found in anything read for this job, so worked out or not checked: 4.2 t.', 'The steel for the roof weighs about 4.2 t.'],
]

test('the line in the list is the one a person would pick, in at least 27 of 30', () => {
  assert.equal(ENDINGS.length, 30)
  const other = ENDINGS.flatMap(([text, line]) => { const got = nextLine(text); return got === line ? [] : [`${JSON.stringify(got)} instead of ${JSON.stringify(line)}`] })
  assert.ok(other.length <= 3, other.join('\n'))
})

test('quick replies: three at most, short, once each, and only what a person would say', () => {
  assert.deepEqual(repliesOf(['Compare the three', 'Which is in stock?', 'Make a table', 'And the fourth']), ['Compare the three', 'Which is in stock?', 'Make a table'])
  assert.deepEqual(repliesOf([' Make a table ', 'make a TABLE', 'x'.repeat(41), 'x'.repeat(40), '', '  ', 5, null, 'two\nlines']), ['Make a table', 'x'.repeat(40)])
  for (const promise of ['Here is the file:', "Here's the list", 'I will send it later', "I'll check", 'Let me look', 'The table:', 'Attached']) assert.deepEqual(repliesOf([promise]), [], promise)
  for (const yes of ['Yes', 'Yes, send it', 'OK', 'Okay do that', 'Go ahead', 'Send it to them', 'Please submit the form', 'Delete the old one', 'Haan, bhejo', 'theek hai', 'हाँ भेज दो', 'जी', 'I approve', 'Pay the fee', 'Do it']) assert.deepEqual(repliesOf([yes]), [], yes)
  for (const brings of ['Ask rao@doors.example', 'Use www.doors.example', 'Look at doors.in', 'Call 9876543210', 'https://x.example']) assert.deepEqual(repliesOf([brings]), [], brings)
  assert.deepEqual(repliesOf(['Kya sasta hai?', 'सबसे सस्ता कौन सा है?', 'Is it in stock?', 'Show it as a table']), ['Kya sasta hai?', 'सबसे सस्ता कौन सा है?', 'Is it in stock?'])
  assert.deepEqual(repliesOf(['Make a\u202Etable', 'Make\u200B it']), [], 'nothing hidden')
  for (const wrong of [undefined, 'Make a table', {}, 7]) assert.deepEqual(repliesOf(wrong), [])
})

test('only the coworker that talks to the person offers replies, and nothing says it may be a yes', () => {
  const names = (helper: boolean) => Object.keys(finishTool([], helper).parameters.properties)
  assert.deepEqual([names(false).includes('replies'), names(true).includes('replies')], [true, false])
})

test('what a question may show: a file of the job by its short name, with lines, each once', () => {
  const args = { questions: [{ question: 'a', show: 'f3', choices: ['x', { choice: 'y', show: 'f3:12-16' }, { choice: 'z', show: 'f3' }] }, { question: 'b', show: '../etc' }, { question: 'c', show: 'f1:0x' }, { question: 'd', show: 7 }] }
  assert.deepEqual(wanted(args), ['f3', 'f3:12-16'])
  for (const odd of [null, {}, { questions: 'x' }]) assert.deepEqual(wanted(odd), [])
})

test('four questions in one form, not five', () => {
  const q = (n: number) => ({ questions: Array.from({ length: n }, (_, i) => ({ question: `Q${i}?` })) })
  assert.ok(answerFor(q(4), ['a', 'b', 'c', 'd']))
  assert.equal(answerFor(q(5), ['a', 'b', 'c', 'd', 'e']), null)
})

test('what fills the model: each part apart, and together everything that goes out', () => {
  const note = momentNote(storeParts({ notes: '- Paint: lime white', tell: 'Asked to be told: the site is closed on Monday' }))
  const call = (id: string, name: string) => ({ id, name, args: '{"a":1}' })
  const base = { tools: [{ name: 'web__read', description: 'Read a page', parameters: {} }], messages: [{ role: 'system' as const, text: 'Rules. '.repeat(10) }, { role: 'user' as const, text: `Look at it${note}` }] }
  const one = fillOf(base)
  assert.ok(one.rules > 10 && one.tools > 5 && one.memory > 10 && one.talk > 0 && one.results === 0, JSON.stringify(one))
  assert.equal(fillOf({ ...base, messages: [base.messages[0]!, { role: 'user', text: 'Look at it' }] }).memory, 0)
  const two = fillOf({ ...base, messages: [...base.messages, { role: 'assistant', text: '', toolCalls: [call('c1', 'web__read'), call('c2', 'memory__recall')] }, { role: 'tool', callId: 'c1', text: 'A page. '.repeat(30) }, { role: 'tool', callId: 'c2', text: 'A note. '.repeat(20) }] })
  assert.ok(two.results > 50 && two.memory > one.memory + 30 && two.talk > one.talk && two.rules === one.rules, JSON.stringify(two))
  assert.equal(sumOf(two), two.rules + two.tools + two.memory + two.talk + two.results)
})
