// Names put right in what was heard (PJ3). The wrong spellings are made up by hand after how such programs write Indian
// names; they were not measured with real people. Two things must hold: most names come right, and no real word is changed.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { hintOf } from '../../../lib/coworkers/speech'
import { Names, soundOf } from '../../../lib/coworkers/voice-names'

/** The name, then ways it comes back. All names are made up. */
const HEARD: Array<[string, string[]]> = [
  ['Kothari', ['Cothari', 'Kotari', 'Khothari', 'Kothary', 'Koth ari']], ['Rathore', ['Rathor', 'Ratore', 'Raathore']], ['Mehrotra', ['Mehrotara', 'Merotra', 'Mehrothra']],
  ['Bhattacharya', ['Batacharya', 'Bhatacharya', 'Battacharia']], ['Deshmukh', ['Deshmuk', 'Deshmook', 'Desmukh']], ['Vaishnavi', ['Vaishnavee', 'Waishnavi', 'Vaisnavi']],
  ['Srinivasan', ['Shrinivasan', 'Sreenivasan', 'Srinivaasan']], ['Lakshmi', ['Laxmi', 'Lakshmee', 'Laksmi']], ['Chaudhary', ['Choudhary', 'Chaudhari', 'Chowdhary']],
  ['Sheetal', ['Shital', 'Sheethal', 'Seetal']], ['Dhananjay', ['Dananjay', 'Dhananjai', 'Dhanunjay']], ['Venkatesh', ['Wenkatesh', 'Venkatesha', 'Venkathesh']],
  ['Gokhale', ['Gokhle', 'Gokale', 'Gokhaley']], ['Phadke', ['Fadke', 'Phadkey', 'Phadkay']], ['Jharokha', ['Jaroka', 'Jharoka', 'Zharokha']],
  ['Ghanshyam', ['Ganshyam', 'Ghansham', 'Ghanshiam']], ['Tejaswini', ['Tejasvini', 'Thejaswini', 'Tejaswinee']], ['Mukherjee', ['Mukherji', 'Mookherjee', 'Mukerjee']],
  ['Yashodhara', ['Yashodara', 'Yashodhra', 'Yasodhara']], ['Bhuvaneshwar', ['Bhubaneshwar', 'Buvaneshwar', 'Bhuvaneswar']],
]
const names = HEARD.map(([n]) => n)

test('at least nine of ten names that were written the way they sound come right', () => {
  const n = new Names(names)
  let all = 0
  const wrong: string[] = []
  for (const [name, ways] of HEARD) for (const w of ways) { all++; const out = n.right(`Please call ${w} about the drawing.`); if (out !== `Please call ${name} about the drawing.`) wrong.push(`${w}: ${out}`) }
  assert.ok((all - wrong.length) / all >= 0.9, `${all - wrong.length} of ${all}\n${wrong.join('\n')}`)
  // Nothing may come out as another name.
  for (const w of wrong) assert.ok(!names.some((x) => w.split(': ')[1]!.includes(x) && !HEARD.find(([k]) => k === x)![1].includes(w.split(':')[0]!)), w)
})

const PLAIN = `Please find the setback rules for a residential plot. The parapet is one metre high and the plinth is raised. Send the revised floor plan to the client by Friday evening.
Open the proposal for the school project and make it shorter. Compare the two quotations and tell me which one is cheaper. Remind me every Monday at ten to check the pending drawings.
Make an Excel sheet of all the doors and windows. Fill in the building permit form but do not submit it. What does this error on my screen mean? Draft a polite email about the late payment.
Find three suppliers of toughened glass. Do not delete anything from the site photos folder. How much floor area is allowed on the corner plot? Summarise the meeting notes and list who has to do what.
Book a site visit with the contractor in January. Check whether the fire staircase width follows the code. Turn this Word document into a PDF with page numbers. Which tasks are late on the hospital project?
Save this as a skill so that you can repeat it next month. Move the presentation to Wednesday and tell the whole team. Look for new government tenders for school buildings. The lintel level is wrong on sheet four.
The louvred screens face west and the mullions are too thin. We need waterproofing in the basement and on the terrace. The bill of quantities has a mistake in the plastering item. Change the vitrified tiles to granite in the lobby.
The structural engineer has not approved the column sizes. Add a wheelchair ramp near the main entrance. The balcony railing must be higher than one metre. Ask the electrician about the conduit in the false ceiling.
The rain water harvesting pit is missing. Increase the parking by two bays. The client wants a warmer colour for the reception. Show me the section through the staircase. The kitchen cabinets clash with the window sill.
Export the drawings to the shared drive. The carpet area is less than we promised. Rename the layers in the drawing. The invoice number is missing on the second page. The survey shows a slope towards the north.
Prepare a checklist for the municipal submission. The approval came with four conditions. The mason will come tomorrow morning. The shuttering must stay for two weeks. Pour the concrete before the monsoon.
Tell the landscape consultant about the borewell. The septic tank is too close to the boundary wall. The lift shaft needs ventilation. Measure the distance between the columns again. The render looks too dark.
The mood board needs softer fabrics. Replace the pendant lamps in the dining room. The wardrobe shutters should slide. The skirting is not in the estimate. The verandah roof leaks near the gutter.
The facade needs shading on the south side. Check the turning radius for the fire engine. The staircase has nineteen risers. The soil report recommends a raft foundation. The budget went up by twelve lakh rupees.
The tender closes on Thursday at noon. The bidder must attach an affidavit. We forgot the earnest money deposit. Print three copies on large sheets. The scale of the site plan is wrong. Mark the trees that will stay.
The carpenter asked for the shop drawings. The plumbing riser moves to the other shaft. The mezzanine is not allowed in this zone. The architect signed the certificate. Keep the old brick wall as it is.
Kal subah site par milte hain. Mujhe naya naksha bhejo aur client ko batao. Abhi kaam khatam nahi hua hai. Khidki thodi badi chahiye. Yeh deewar galat jagah hai. Paisa kab milega? Theek hai, shaam tak kar do.`

test('no real word is ever changed, in a hundred sentences and with many names', () => {
  const sentences = PLAIN.match(/[^.?!]+[.?!]/g)!.map((s) => s.trim())
  assert.ok(sentences.length >= 70, String(sentences.length))
  // Names that sound like words of the sentences are the hard ones.
  const many = new Names([...names, 'Payal Mistry', 'Kalpana Sheth', 'Milind Raste', 'Tara Menon', 'Mira Bhel', 'Nakshatra Heights', 'Khidkiwala', 'Shama Parekh', 'Dhruv Plinthe', 'Rohan Lintal', 'Parapat', 'Setbak Villa', 'Klient', 'Kolum', 'Mirra', 'Subahu', 'Devaar', 'Rezidenshal', 'Balkoni', 'Kontrakter', 'Fasaad', 'Tayls', 'Granit', 'Meson', 'Rekha Risar', 'Shatring', 'Kornar'])
  for (const s of sentences) assert.equal(many.right(s), s)
})

test('what cannot be told apart, what is short, and what is in Hindi letters stays as it was heard', () => {
  assert.equal(new Names(['Meena Rathi', 'Mina Joshi']).right('Ask Meenah today'), 'Ask Meenah today')
  assert.equal(new Names(['Meenal', 'Minal']).right('Ask Meenaal today'), 'Ask Meenaal today')
  assert.equal(new Names(['Meenal', 'Minal']).right('Ask minal today'), 'Ask Minal today')
  assert.equal(new Names(['Anu', 'Om']).right('An om was sung by Ano'), 'An om was sung by Ano')
  assert.equal(new Names(['Kothari']).right('कोठारी जी को बताओ'), 'कोठारी जी को बताओ')
  assert.equal(new Names(['कोठारी']).right('Tell Cothari'), 'Tell Cothari')
  assert.equal(new Names([]).right('Tell Cothari'), 'Tell Cothari')
  assert.equal(new Names(['Kothari']).right(''), '')
  // Only the name changes: signs, spaces and the rest stay letter by letter.
  assert.equal(new Names(['Kothari', 'Deshmukh']).right('  (Cothari),\tDeshmook’s  plan: 2.5 m!'), '  (Kothari),\tDeshmukh’s  plan: 2.5 m!')
})

test('sounds: Indian spellings of one sound fall together, different names do not', () => {
  for (const [a, b] of [['Laxmi', 'Lakshmi'], ['Vikas', 'Wikaas'], ['Bharat', 'Barath'], ['Sheela', 'Shila']]) assert.deepEqual(soundOf(a!), soundOf(b!), `${a} ${b}`)
  for (const [a, b] of [['Kothari', 'Kohli'], ['Ramesh', 'Rajesh'], ['Suresh', 'Mahesh'], ['Mehta', 'Mehra'], ['Anil', 'Sunil']]) assert.notDeepEqual(soundOf(a!).bones, soundOf(b!).bones, `${a} ${b}`)
  const n = new Names(['Ramesh', 'Rajesh', 'Suresh', 'Mahesh', 'Naresh', 'Dinesh'])
  for (const x of ['Ramesh', 'Rajesh', 'Suresh', 'Mahesh', 'Naresh', 'Dinesh']) assert.equal(n.right(`Ask ${x}.`), `Ask ${x}.`)
  assert.equal(n.right('Ask Ganesh.'), 'Ask Ganesh.')
})

test('the hint holds at most fifty names and is never cut inside a name', () => {
  assert.equal(hintOf([]), '')
  assert.equal(hintOf(Array.from({ length: 80 }, (_, i) => `N${i}`)).split(', ').length, 50)
  const long = hintOf(Array.from({ length: 50 }, (_, i) => `Project number ${i} of the made up town`))
  assert.ok(long.length <= 700 && long.endsWith('of the made up town'), long.slice(-40))
})

test('a huge text is quick', () => {
  const n = new Names(Array.from({ length: 900 }, (_, i) => `Bhat${'aeiou'[i % 5]}n${'kgtdpbmnrl'[i % 10]}${'aeiou'[(i >> 2) % 5]}r${i % 7 === 0 ? 'na' : 'ki'}`))
  const at = Date.now()
  n.right('Zyxnar qwarn blorp Bhatonkir and the plan. '.repeat(400))
  assert.ok(Date.now() - at < 4000, String(Date.now() - at))
})
