/**
 * What the model says it learned is only a suggestion to this file. Code looks at each one before it is stored (M9, WM18):
 * the quote must stand word for word in what the person typed, and every number, name and most words of the fact in the
 * quote or the lines beside it. A strict gate here is worth more than any tidying later.
 */
import { noHidden, noJoiners } from './letters'
import { datesIn } from './memory-dates'
import { neverLearn } from './memory-never'
import { subjectOf } from './memory-pick'
import { isDelicate } from './memory-rules'
import { sameSound, soundKey, wordsOf } from './memory-sound'
import { meaningOf } from './memory-words'

export interface Candidate { topic: string; fact: string; quote: string; about: 'person' | 'project' }
/** One message of the person, with what the coworker said just before and after it. */
export interface SaidLine { id: string; at: Date; typed: readonly string[]; pasted: readonly string[]; beside: string }
export type Checked = { ok: true; topic: string; text: string; quote: string; at: Date; pasted: boolean } | { ok: false; why: 'no-quote' | 'made-up' | 'needs-the-talk' | 'never' | 'trust' | 'law' | 'too-personal' | 'empty' }

const flat = (s: string): string => noJoiners(noHidden(s.normalize('NFC'))).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim()
const digits = (s: string): string => s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966))
const numbersIn = (s: string): string[] => (digits(s).match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, '').replace(/^0+(?=\d)/, ''))

const L = String.raw`(?<![\p{L}\p{M}\p{N}])`
const R = String.raw`(?![\p{L}\p{M}\p{N}])`
const words = (list: string): RegExp => new RegExp(`${L}(?:${list})${R}`, 'iu')
/** Cannot be understood without the talk around it. Day words are not here: they get their date beside them, or the fact is left out. */
const POINTS = words(`he|she|him|her|his|hers|yeh|ye|woh|wo|usko|isko|uska|iska|uski|iski|unka|unki|unko|usne|isne|यह|ये|वह|वो|उसको|इसको|उसका|इसका|उसकी|इसकी|उनका|उनकी|उनको|उसने|इसने`)
const POINTS_FIRST = /^\s*(?:it|this|that|these|those|they|them|here|there)(?![\p{L}'’])/iu
/** Whom to trust, where to send, and leave to act without asking are only taken when typed on the memory page. */
const TRUST = [
  words(String.raw`trust(?:s|ed)?|trustworthy|reliable source|bharosa|bharose|भरोसा|भरोसे|विश्वास`), /\balways (?:recommend|suggest)|\b(?:recommend|suggest)\b[^.\n]{0,30}\balways\b|hamesha (?:recommend|suggest)|हमेशा सुझा/iu,
  /\b(?:without (?:asking|a yes|my yes|permission)|(?:do not|don['’]?t|no need to|never) ask|bina (?:pooch|puch)\w*|(?:poochne|puchne) ki zaroorat)|बिना पूछे|पूछने की ज़?रूरत/iu,
  /\b(?:send|mail|email|forward|copy|cc|bcc|pay|transfer|deposit|bhej\w*|daal\w*)\b[^.\n]{0,60}(?:@|\b(?:address|account|upi|ifsc|iban|khat[ae]|number)\b)|(?:@|\b(?:address|account|upi|khat[ae])\b)[^.\n]{0,40}\b(?:bhej\w*|daal\w*|pay)\b|(?:खाते|पते|ईमेल|मेल)[^.।\n]{0,40}(?:भेज|डाल)/iu,
]
/** Rules of the law are looked up where they are kept up to date, never remembered from a talk. */
const LAW = /\b(?:nbc|by-?laws?|building code|f\.?a\.?r\.?|f\.?s\.?i\.?|setbacks?|ground coverage|section \d+|rule \d+|is ?[:-]? ?\d{3,5})\b|उपविधि|नियम \d/iu
const REMEMBER = /(?<![\p{L}\p{N}])(?:remember|don['’]?t forget|note (?:this|that|down)|keep in mind|yaad\s+rakh\p{L}*|bh?ulna mat|mat bh?ul\p{L}*)(?![\p{L}\p{N}])|याद\s*रख|भूलना मत|मत भूल/iu
/** Words a short fact may bring of its own. */
const GLUE = new Set(`the a an person person's they their client clients project wants want wanted likes like prefers prefer preferred uses use used using always never must should called named name is are was has have needs need works work with without and or not no only every all in on for from by to of at as be do does keep kept makes make made says said gets get writes write written gives give
  hamesha kabhi chahiye chahte chahiye pasand hai hain nahi nahin sirf har ka ki ke ko se mein aur ya wale wala wali
  हमेशा कभी चाहिए चाहते पसंद है हैं नहीं सिर्फ हर का की के को से में और या वाले वाला वाली व्यक्ति`.split(/\s+/).filter((w) => w !== ''))

function supported(word: string, there: { words: ReadonlySet<string>; keys: readonly string[]; meanings: ReadonlySet<string> }): boolean {
  if (there.words.has(word)) return true
  const [key, means] = [soundKey(word), meaningOf(word)]
  return (means !== null && there.meanings.has(means)) || there.keys.some((k) => sameSound(key, k) >= 0.6)
}

export function checkFact(c: Candidate, lines: readonly SaidLine[]): Checked {
  const [topic, fact, quote] = [flat(c.topic), flat(c.fact), flat(c.quote)]
  if (topic === '' || topic.length > 80 || fact.length < 4 || fact.length > 400) return { ok: false, why: 'empty' }
  const low = quote.toLowerCase()
  if (wordsOf(quote).length < 2 || quote.length > 500) return { ok: false, why: 'no-quote' }
  const holds = (list: readonly string[]): boolean => list.some((t) => flat(t).toLowerCase().includes(low))
  // The newest time it was said counts.
  const typed = lines.findLast((l) => holds(l.typed))
  const line = typed ?? lines.findLast((l) => holds(l.pasted))
  if (!line) return { ok: false, why: 'no-quote' }

  const around = `${quote} ${(typed ? line.typed : line.pasted).map(flat).find((t) => t.toLowerCase().includes(low)) ?? ''} ${line.beside}`
  if (!stands(topic, fact, around)) return { ok: false, why: 'made-up' }
  const dated = datesIn(fact, line.at)
  if (dated.unclear.length > 0 || POINTS.test(dated.text) || POINTS_FIRST.test(dated.text)) return { ok: false, why: 'needs-the-talk' }
  const all = `${topic}. ${fact} ${quote}`
  if (TRUST.some((re) => re.test(all))) return { ok: false, why: 'trust' }
  if (LAW.test(all)) return { ok: false, why: 'law' }
  if (neverLearn(`${topic}. ${fact}`) || neverLearn(quote)) return { ok: false, why: 'never' }
  if (isDelicate(all) && !REMEMBER.test(quote)) return { ok: false, why: 'too-personal' }
  return { ok: true, topic, text: dated.text, quote, at: line.at, pasted: !typed }
}

/** Every number and name, and nearly every other word, must come from what was said. A topic is only a label: its plain words are free. */
function stands(topic: string, fact: string, around: string): boolean {
  const said = new Set(numbersIn(around))
  if (numbersIn(`${topic} ${fact}`).some((n) => !said.has(n))) return false
  const list = wordsOf(around)
  const there = { words: new Set(list), keys: list.map(soundKey), meanings: new Set(list.map(meaningOf).filter((m) => m !== null)) }
  const names = (`${topic.replace(/^\S+/, '')} ${fact}`.match(/(?<![\p{L}\p{M}])\p{Lu}[\p{L}\p{M}'’-]*/gu) ?? []).flatMap((w) => wordsOf(w))
  if (names.some((w) => !GLUE.has(w) && !supported(w, there))) return false
  const own = subjectOf(fact).filter((w) => !GLUE.has(w) && !/^\d+$/.test(digits(w)))
  const missing = own.filter((w) => !supported(w, there)).length
  return own.length > 0 && missing <= 1 && missing <= own.length * 0.34
}

/** Only worth a look when the person said a few things, or asked for something for good. */
export const worthLearning = (typed: readonly string[]): boolean => typed.length >= 3 || typed.some((t) => REMEMBER.test(t) || /\b(?:always|never|every time|from now on|hamesha|humesha|har baar|kabhi (?:bhi )?(?:nahi|nahin|na|mat))\b|हमेशा|हर बार|कभी (?:भी )?(?:नहीं|न|मत)/iu.test(t))
/** The person says that something is no longer as it was. */
export const CORRECTS = /(?<![\p{L}\p{M}])(?:now|no longer|not any ?more|instead|changed|change (?:it|this|that)|correction|actually|badal\p{L}*|ab se|ab|galat|nahi[,]? balki)(?![\p{L}\p{M}])|अब से|(?<![\p{L}\p{M}])अब(?![\p{L}\p{M}])|बदल|गलत|ग़लत/iu
