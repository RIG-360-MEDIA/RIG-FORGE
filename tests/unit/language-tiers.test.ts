// Gap C8: language tiers, script detection, abstain with a message.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { languageDecision, queryLanguage, tierOf } from '../../lib/rag/language-tiers'

test('guaranteed: English, Hindi, Hinglish, romanised Hindi', () => {
  assert.equal(queryLanguage('What is the maximum FAR for a residential plot?'), 'en')
  assert.equal(queryLanguage('देहरादून में आवासीय भूखंड का अधिकतम एफएआर कितना है?'), 'hi')
  assert.equal(queryLanguage('Dehradun में FAR कितना है'), 'hinglish')
  assert.equal(queryLanguage('dehradun mein aawasiya bhukhand ka far kitna hai'), 'hi-Latn')
  for (const l of ['en', 'hi', 'hinglish', 'hi-Latn'] as const) assert.equal(tierOf(l), 'guaranteed')
})

test('next tier by script: Marathi, Gujarati, Tamil, Kannada, Telugu, Malayalam, Bengali', () => {
  assert.equal(queryLanguage('कमाल एफएसआय किती आहे'), 'mr')
  assert.equal(queryLanguage('મહત્તમ એફએસઆઈ કેટલું છે'), 'gu')
  assert.equal(queryLanguage('அதிகபட்ச தள பரப்பு விகிதம் என்ன'), 'ta')
  assert.equal(queryLanguage('ಗರಿಷ್ಠ ಎಫ್‌ಎಆರ್ ಎಷ್ಟು'), 'kn')
  assert.equal(queryLanguage('గరిష్ట ఎఫ్ఏఆర్ ఎంత'), 'te')
  assert.equal(queryLanguage('പരമാവധി എഫ്എആർ എത്ര'), 'ml')
  assert.equal(queryLanguage('সর্বোচ্চ এফএআর কত'), 'bn')
  for (const l of ['mr', 'gu', 'ta', 'kn', 'te', 'ml', 'bn'] as const) assert.equal(tierOf(l), 'next')
})

test('best-effort: other scripts', () => {
  assert.equal(queryLanguage('زیادہ سے زیادہ ایف اے آر کیا ہے'), 'ur')
  assert.equal(tierOf('ur'), 'best-effort')
  assert.equal(tierOf('und'), 'best-effort')
})

const hindiPassage = { text: 'आवासीय भूखंड के लिए अधिकतम एफ.ए.आर. 1.75 होगा और भू-आच्छादन 60 प्रतिशत होगा।' }
const tamilPassage = { text: 'குடியிருப்பு மனைக்கு அதிகபட்ச தள பரப்பு விகிதம் 1.75 ஆகும் மற்றும் தரை பரப்பு 60 சதவீதம்.' }

test('guaranteed languages answer across languages', () => {
  assert.equal(languageDecision('What is the maximum FAR?', [hindiPassage]).abstain, undefined)
})

test('next tier: abstains with a message when no passage is in its script', () => {
  const d = languageDecision('அதிகபட்ச தள பரப்பு விகிதம் என்ன', [hindiPassage])
  assert.equal(d.tier, 'next')
  assert.match(d.abstain ?? '', /No documents in Tamil/)
})

test('next tier: answers from passages in its own script', () => {
  assert.equal(languageDecision('அதிகபட்ச தள பரப்பு விகிதம் என்ன', [hindiPassage, tamilPassage]).abstain, undefined)
})

test('best-effort with own-script passages: answered with a caution', () => {
  const urdu = { text: 'رہائشی پلاٹ کے لیے زیادہ سے زیادہ ایف اے آر ایک اعشاریہ سات پانچ ہوگا اور زمینی احاطہ ساٹھ فیصد ہوگا' }
  const d = languageDecision('زیادہ سے زیادہ ایف اے آر کیا ہے', [urdu])
  assert.equal(d.abstain, undefined)
  assert.match(d.note ?? '', /limited/)
})
