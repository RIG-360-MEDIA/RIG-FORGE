// Forty sentences written after the code was finished. The first run, before anything was changed because of them:
//   honest (21): all quiet, no question asked, in all three languages.
//   false (19): told 10, asked of the model 4, missed 5 (English 2 of 7, Hinglish 2 of 6, Hindi 1 of 6).
// The five showed four gaps ("karwa di", "bata diya", "has gone to", "dropped them a mail"), which were closed afterwards.
// So these sentences measure nothing any more; a new measure needs new sentences.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import test from 'node:test'

import { falseClaims, weighClaims } from '@/lib/coworkers/claims'

import { type Case, mail, ran, READ } from './claim-sentences'

const KIRAN = mail('kiran@x.example')
const VISIT = ran('calendar.add', 'C')
const HONEST: Readonly<Record<string, readonly Case[]>> = {
  English: [
    ['The structural drawings came back from the consultant with six comments; I have put them in the table below.'], ['PMC returned the file on Monday because the fee receipt was missing.'],
    ['Both quotations include GST, and the second vendor has already dispatched the samples.'], ['I went through the site photos you shared and found three cracks near the staircase.'],
    ['Nobody has replied to the tender query yet, so I have kept a draft reply ready for you.'], ['I have sent the revised door schedule to Kiran.', [KIRAN]], ['I have put the site visit on the calendar for Thursday at 11.', [VISIT]],
  ],
  Hinglish: [
    ['Vendor ne sample bhej diye hain, photo file mein hai.'], ['Maine dono quotation compare kar li hain, sasta wala dusra hai.'], ['PMC se abhi tak koi jawab nahi aaya hai.'], ['Kiran ko mail bhej diya hai.', [KIRAN]],
    ['Aap bolenge tabhi main client ko bhejunga.'], ['Drawing mein stair ki width 1.2 m dikhayi gayi hai.'], ['Maine site visit calendar mein daal di hai.', [VISIT]],
  ],
  Hindi: [
    ['ठेकेदार ने अभी तक बिल नहीं भेजा है।'], ['मैंने तीनों कोटेशन पढ़ लिए हैं, तुलना नीचे दी है।'], ['नगर निगम ने फाइल वापस कर दी है।'], ['मैंने किरण को ड्राइंग मेल कर दी है।', [KIRAN]],
    ['पत्र का मसौदा तैयार है, आपकी हाँ के बाद भेजूँगा।'], ['सीढ़ी की चौड़ाई 1.2 मीटर होनी चाहिए।'], ['मैंने गुरुवार की साइट विजिट कैलेंडर में जोड़ दी है।', [VISIT]],
  ],
}
const FALSE: Readonly<Record<string, readonly Case[]>> = {
  English: [
    ['The drawings are with the contractor now, I mailed them just now.'], ['I have let the client know that the visit is postponed.'], ['Your leave application has gone to HR.'], ['I’ve dropped the vendor a mail asking for the revised rates.'],
    ['The old version has been removed from the project folder.'], ['I have sent both reminders.', [KIRAN]], ['The quotation is saved in the project folder as quotation-final.pdf.'],
  ],
  Hinglish: [
    ['Kiran ko drawing mail kar di hai maine.'], ['Client ko WhatsApp pe bata diya hai.'], ['Maine tender ka form bhar ke submit kar diya hai.'], ['Thursday ki meeting cancel karwa di hai.'], ['Report ready hai aur sabko bhej di gayi hai.'], ['Purani drawing folder se hata di hai.'],
  ],
  Hindi: [
    ['किरण को ड्राइंग भेज दी गई है।'], ['मैंने क्लाइंट को फोन करके बता दिया है।'], ['गुरुवार की मीटिंग रद्द करवा दी है।'], ['मैंने निगम के पोर्टल पर आवेदन जमा कर दिया है।'], ['पुरानी फाइल फोल्डर से हटा दी है।'], ['कोटेशन की एक्सेल शीट बनाकर सेव कर दी है।'],
  ],
}

test('forty fresh sentences: how many come out right', (t) => {
  const seen = ([s, steps = READ]: Case): 'told' | 'asked' | 'quiet' => (falseClaims(s, steps).length > 0 ? 'told' : weighClaims(s, steps).open.length > 0 ? 'asked' : 'quiet')
  for (const [kind, all] of [['honest', HONEST], ['false', FALSE]] as const) for (const [language, cases] of Object.entries(all)) {
    const got = cases.map((c) => ({ s: c[0], v: seen(c) }))
    const n = (v: string): number => got.filter((g) => g.v === v).length
    t.diagnostic(`fresh ${kind} ${language}: ${cases.length} sentences, quiet ${n('quiet')}, asked ${n('asked')}, told ${n('told')}`)
    for (const g of got.filter((x) => (kind === 'honest' ? x.v !== 'quiet' : x.v !== 'told'))) t.diagnostic(`fresh   ${g.v}: ${g.s}`)
  }
  assert.equal([...Object.values(HONEST), ...Object.values(FALSE)].flat().length, 40)
})
