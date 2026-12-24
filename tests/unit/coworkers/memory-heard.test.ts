// Two things code must hear in what a person types, in English, Hindi and Hindi in English letters: that a reminder's
// subject has come up, and that the question is about something from before. Counted on lists written before the code was tuned.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { heard, rank } from '../../../lib/coworkers/memory-pick'
import { asksAboutPast } from '../../../lib/coworkers/memory-past'
import { meaningOf } from '../../../lib/coworkers/memory-words'

const REMINDERS: Record<string, string[]> = {
  tender: ['sector 62 tender'], rate: ['steel rate'], drawing: ['lift drawing'], fire: ['fire noc'], mapsheet: ['site plan revision'],
  visit: ['site visit'], bill: ['contractor bill'], sample: ['tile sample'], parking: ['parking layout'], roof: ['roof waterproofing'],
}
const COMES_UP: ReadonlyArray<readonly [string, string]> = [
  ['tender', 'Open the tender for sector 62 please'], ['rate', 'What rates of steel did we take?'], ['drawing', 'Check the drawings of the lift'], ['fire', 'Has the fire NOC come?'], ['mapsheet', 'Send the revision of the site plan'],
  ['visit', 'Plan my site visits for next week'], ['bill', 'The contractor sent his bill'], ['sample', 'Which tile samples are approved?'], ['parking', 'Redo the layout for parking'], ['roof', 'Write about waterproofing of the roof'],
  ['tender', 'sector 62 wala tender kholo'], ['rate', 'sariya ka rate batao'], ['drawing', 'lift ki drawing check karo'], ['fire', 'fire noc aa gayi kya'], ['mapsheet', 'site plan ka revision bhejo'],
  ['visit', 'kal site visit hai'], ['bill', 'contractor ka bil aaya hai'], ['sample', 'tile ka sample dikhao'], ['parking', 'parking ka layout badlo'], ['roof', 'chhat ki waterproofing karni hai'],
  ['tender', 'सेक्टर 62 का टेंडर खोलो'], ['rate', 'स्टील का रेट बताओ'], ['drawing', 'लिफ्ट की ड्राइंग देखो'], ['fire', 'फायर एनओसी आ गई क्या'], ['mapsheet', 'साइट प्लान का रिवीज़न भेजो'],
  ['visit', 'कल साइट विजिट है'], ['bill', 'ठेकेदार का बिल आया है'], ['sample', 'टाइल का सैंपल दिखाओ'], ['parking', 'पार्किंग का लेआउट बदलो'], ['roof', 'छत की वॉटरप्रूफिंग करनी है'],
]
const NOT: readonly string[] = [
  'Open the tender for sector 26 please', 'Sector 62 metro map', 'What rate of cement did we take?', 'The steel has arrived', 'Check the lift lobby', 'Draw the stairs', 'The fire doors are late', 'Plan the week', 'The site is muddy', 'Send the floor plan',
  'Pay the electricity bill', 'The contractor is late', 'Which paint samples are approved?', 'Tile the bathroom', 'Parking is full today', 'Redo the layout for the kitchen', 'The roof is high', 'Write to the client', 'Make a table of areas', 'Translate this page',
  'How many flats are there?', 'Compare two generators', 'Book a meeting room', 'What is the setback here?', 'Make a cover letter', 'List the open tenders of the month', 'Show the visitors list', 'Resize the picture', 'Who sent the mail?', 'Count the doors',
  'sector 26 wala tender kholo', 'cement ka rate batao', 'lift band hai', 'seedhi ki drawing banao', 'site par paani hai', 'bijli ka bil bharo', 'paint ka sample dikhao', 'kitchen ka layout badlo', 'chhat ka plaster', 'client ko chitthi likho',
  'kal chhutti hai', 'naksha bhejo', 'kitne flat hain', 'kamre ka size batao', 'farsh ka kaam kab hoga', 'thekedar ko phone karo', 'meeting kab hai', 'hisaab banao', 'mail padho', 'photo chhoti karo', 'darwaze gino',
  'सेक्टर 26 का टेंडर खोलो', 'सीमेंट का रेट बताओ', 'लिफ्ट बंद है', 'सीढ़ी की ड्राइंग बनाओ', 'साइट पर पानी है', 'बिजली का बिल भरो', 'पेंट का सैंपल दिखाओ', 'किचन का लेआउट बदलो', 'छत का प्लास्टर', 'ग्राहक को चिट्ठी लिखो',
  'कल छुट्टी है', 'नक्शा भेजो', 'कितने फ्लैट हैं', 'कमरे का साइज बताओ', 'ठेकेदार को फोन करो', 'बैठक कब है', 'हिसाब बनाओ', 'मेल पढ़ो', 'दरवाज़े गिनो',
]

test('ten reminders, 100 messages in three ways of writing: at least 27 of 30 right moments, at most 2 wrong ones', () => {
  assert.deepEqual([COMES_UP.length, NOT.length], [30, 70])
  const all = Object.entries(REMINDERS)
  const told = (text: string): string[] => all.filter(([, phrases]) => heard(phrases, text) !== null).map(([name]) => name)
  const missed = COMES_UP.filter(([name, text]) => !told(text).includes(name))
  const wrong = [...NOT.flatMap((text) => told(text).map((n) => `${n}: ${text}`)), ...COMES_UP.flatMap(([name, text]) => told(text).filter((n) => n !== name).map((n) => `${n}: ${text}`))]
  assert.ok(missed.length <= 3, `missed ${missed.length}: ${missed.map(([n, x]) => `${n}: ${x}`).join(' | ')}`)
  assert.ok(wrong.length <= 2, `wrong ${wrong.length}: ${wrong.join(' | ')}`)
})

// Put aside: written after the code above was changed for the first list, scored once, and nothing was changed for it.
const REMINDERS_2: Record<string, string[]> = { deposit: ['deposit receipt'], glass: ['glass supplier'], toilet: ['toilet drawing'], approval: ['municipal approval'], generator: ['generator noise'], boundary: ['boundary wall height'], labour: ['labour payment'], elevation: ['front elevation'], inspection: ['slab inspection'], balcony: ['balcony railing'] }
const COMES_UP_2: ReadonlyArray<readonly [string, string]> = [
  ['deposit', 'Where is the receipt of the deposit?'], ['glass', 'Call the glass suppliers'], ['toilet', 'Change the drawings of the toilet'], ['approval', 'Is the municipal approval here?'], ['generator', 'The noise of the generator is too loud'],
  ['boundary', 'What is the height of the boundary wall?'], ['labour', 'Make the labour payments sheet'], ['elevation', 'Colour the front elevation'], ['inspection', 'Book the slab inspection'], ['balcony', 'Which railing for the balcony?'],
  ['deposit', 'deposit ki receipt kahan hai'], ['glass', 'glass supplier ko mail karo'], ['toilet', 'toilet ki drawing badlo'], ['approval', 'municipal manjoori aayi kya'], ['generator', 'generator ka noise zyada hai'],
  ['boundary', 'boundary wall ki unchai kitni hai'], ['labour', 'mazdoor ka payment banao'], ['elevation', 'front elevation ka rang badlo'], ['inspection', 'slab ka inspection kab hai'], ['balcony', 'balcony ki railing lagao'],
  ['deposit', 'डिपॉजिट की रसीद कहाँ है'], ['glass', 'ग्लास सप्लायर को फोन करो'], ['toilet', 'टॉयलेट की ड्राइंग बदलो'], ['approval', 'म्युनिसिपल मंजूरी आई क्या'], ['generator', 'जनरेटर का नॉइज़ ज़्यादा है'],
  ['boundary', 'बाउंड्री दीवार की ऊंचाई बताओ'], ['labour', 'मजदूर का भुगतान बनाओ'], ['elevation', 'फ्रंट एलिवेशन का रंग बदलो'], ['inspection', 'स्लैब का निरीक्षण कब है'], ['balcony', 'बालकनी की रेलिंग लगाओ'],
]
test('the same on ten reminders put aside', () => {
  const all = Object.entries(REMINDERS_2)
  const told = (text: string): string[] => all.filter(([, phrases]) => heard(phrases, text) !== null).map(([name]) => name)
  const missed = COMES_UP_2.filter(([name, text]) => !told(text).includes(name))
  const wrong = [...NOT.flatMap((text) => told(text)), ...COMES_UP_2.flatMap(([name, text]) => told(text).filter((n) => n !== name))]
  process.stdout.write(`# put aside: ${30 - missed.length} of 30 right, ${wrong.length} wrong; missed: ${missed.map((m) => m[1]).join(' | ')}\n`)
  assert.ok(wrong.length <= 2)
})

const PAST: readonly string[] = [
  'What did we decide about the tiles?', 'Which rate did you use for the school?', 'Did we already send the letter?', 'Remind me what the client wanted', 'Use the same as last time', 'As discussed, change the door', 'Carry on with the hospital tender', 'When was the drawing we sent approved?', 'Do you remember the lift size?', 'Show me the previous quotation',
  'pichle hafte kya tay hua tha', 'humne kitna rate diya tha', 'pichli baar wala format lagao', 'client ko kya bheja tha', 'jahan chhoda tha wahin se shuru karo', 'yaad hai lift ka size?', 'kab bheja tha humne', 'kaunsa tile final kiya tha',
  'पिछले हफ्ते क्या तय हुआ था', 'हमने कितना रेट दिया था', 'पिछली बार वाला फॉर्मेट लगाओ', 'ग्राहक को क्या भेजा था', 'जहाँ छोड़ा था वहीं से शुरू करो', 'याद है लिफ्ट का साइज़?', 'कौन सी टाइल फाइनल की थी',
]
const NOW: readonly string[] = [
  'Make a cost table for the school', 'Write a letter to the client', 'What is the setback for a 12 m road?', 'How do I open this file?', 'Compare these two lifts', 'Translate the page into Hindi', 'Which tiles are best for a lobby?', 'Remind me tomorrow at ten', 'Draw a table with four columns', 'Find tenders in Pune',
  'client ko chitthi likho', 'lift ka size kya hai', 'kal meeting hai', 'rate kitna hai steel ka', 'naksha banao', 'ye photo chhoti karo', 'tender kab khulega', 'mail bhej do',
  'ग्राहक को पत्र लिखो', 'लिफ्ट का साइज़ क्या है', 'कल बैठक है', 'स्टील का रेट कितना है', 'नक्शा बनाओ', 'टेंडर कब खुलेगा', 'मेल भेज दो',
]
test('a question about the past is known as one in three ways of writing, and plain work is not taken for one', () => {
  const missed = PAST.filter((x) => !asksAboutPast(x))
  const wrong = NOW.filter((x) => asksAboutPast(x))
  assert.ok(missed.length <= 1, `missed: ${missed.join(' | ')}`)
  assert.ok(wrong.length <= 1, `wrong: ${wrong.join(' | ')}`)
})

test('one and many are the same word, short ones too; what only sounds like a word of the trade is not that word', () => {
  const at = new Date(0)
  const notes = [['Bus', 'Leaves at nine'], ['Beam', 'Two bars below'], ['Kerb', 'Cast on site']].map(([topic, text], i) => ({ id: String(i), topic: topic!, text: text!, sound: null, changedAt: at }))
  const found = (asked: string): string[] => rank(asked, notes).filter((r) => r.strong).map((r) => r.note.topic)
  assert.deepEqual([found('How many beams are there?'), found('Which kerbs?'), found('the bar in it')], [['Beam'], ['Kerb'], ['Beam']])
  assert.deepEqual([found('the glas'), found('bu')], [[], []])
  assert.deepEqual([meaningOf('fees'), meaningOf('फीस'), meaningOf('schools'), meaningOf('offers')], ['fee', 'fee', 'school', 'offer'])
  assert.equal(meaningOf('fish'), null)
})

test('a word that only asks for a detail brings no note about something else', () => {
  const notes = [['File names', 'Drawing files are named project-floor-version'], ['Plumber', 'The plumber is Farid, mobile 555 0101'], ['Address', '12 Lake Road, second floor'], ['Mill gate', 'The gate of the mill is painted green'], ['Door numbers', 'Doors are numbered by floor']]
    .map(([topic, text], i) => ({ id: String(i), topic: topic!, text: text!, sound: null, changedAt: new Date(0) }))
  const found = (asked: string): string[] => rank(asked, notes).filter((r) => r.strong).map((r) => r.note.topic)
  for (const asked of ['What is the name of the tailor?', 'दर्ज़ी का नाम क्या है?', 'darzi ka naam batao', 'Phone number of the tailor', 'दर्ज़ी का नंबर', 'tailor ka mobile number']) assert.deepEqual(found(asked), [], asked)
  assert.deepEqual(found('What is the name of the plumber?'), ['Plumber'])
  assert.deepEqual(found('plumber ka number do'), ['Plumber'])
  assert.deepEqual(found('Rename the drawing files'), ['File names'])
  assert.deepEqual(found('What are the file names like?'), ['File names'])
  assert.deepEqual(found('How do we do door numbers?'), ['Door numbers'])
  assert.deepEqual(found('What is the address of our office?'), ['Address'], 'a note about nothing but the detail')
  assert.ok(found('Which number?').length > 0, 'nothing but the detail was asked')
})
