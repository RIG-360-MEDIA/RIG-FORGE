/**
 * Small decisions about spoken words, made by code (H-12, H-13): is it only "stop", is it the coworker's own voice coming
 * back through the microphone, is it a yes. English, Hindi and Hindi in English letters. Used by the page and the server.
 */
const plain = (s: string): string[] => s.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []

const STOP = new Set(['stop', 'wait', 'quiet', 'enough', 'pause', 'hold on', 'one minute', 'one moment', 'shut up', 'be quiet', 'ruko', 'ruk jao', 'ruko zara', 'rukiye', 'bas', 'bus', 'nahi', 'nahin', 'chup', 'ek minute', 'ek minat', 'thehro', 'रुको', 'रुक जाओ', 'रुकिए', 'रुकिये', 'बस', 'नहीं', 'नही', 'चुप', 'एक मिनट', 'ठहरो', 'no', 'no no', 'okay stop', 'ok stop', 'please stop', 'stop it', 'stop please'])
/** Only this and nothing more: "no, make it 230" is a correction and goes to the coworker. */
export function isStop(text: string): boolean {
  const w = plain(text)
  if (w.length === 0 || w.length > 6) return false
  // "bas bas bas", "stop, stop"
  const once = w.filter((x, i) => x !== w[i - 1])
  return STOP.has(once.join(' ')) || once.every((x) => STOP.has(x))
}

/** The part of it that can also answer a question. */
const NO = new Set(['no', 'no no', 'nahi', 'nahin', 'नहीं', 'नही'].map((w) => w.normalize('NFC')))
export const isNo = (text: string): boolean => { const once = plain(text).filter((x, i, w) => x !== w[i - 1]).join(' '); return NO.has(once) }
const WAIT = new Set(['wait', 'hold on', 'one minute', 'one moment', 'ruko', 'ruk jao', 'ruko zara', 'rukiye', 'ek minute', 'ek minat', 'thehro', 'रुको', 'रुक जाओ', 'रुकिए', 'रुकिये', 'एक मिनट', 'ठहरो'].map((w) => w.normalize('NFC')))
/** "One minute" to a question is no answer: the person is thinking, and the question stays open. */
export const isWait = (text: string): boolean => WAIT.has(plain(text).filter((x, i, w) => x !== w[i - 1]).join(' '))

const PLACES: ReadonlyArray<ReadonlySet<string>> = [['first', 'one', '1', 'pehla', 'pehli', 'पहला', 'पहली'], ['second', 'two', '2', 'doosra', 'doosri', 'dusra', 'dusri', 'दूसरा', 'दूसरी'], ['third', 'three', '3', 'teesra', 'teesri', 'तीसरा', 'तीसरी'], ['fourth', 'four', '4', 'chautha', 'chauthi', 'चौथा', 'चौथी']].map((w) => new Set(w.map((x) => x.normalize('NFC'))))
const POINTS = new Set(['first', 'second', 'third', 'fourth', 'option', 'number', 'choice'])
/** A spoken choice in the exact words of the card: said as it stands, or as "the second one". Anything else stays what was said. */
export function choiceSaid(text: string, choices: readonly string[]): string {
  const said = plain(text)
  const same = choices.filter((c) => plain(c).join(' ') === said.join(' '))
  if (same.length === 1) return same[0]!
  const w = said.filter((x) => !['the', 'one', 'option', 'number', 'choice', 'wala', 'wali', 'वाला', 'वाली'].includes(x) || said.length === 1)
  const short = w.length === 0 ? said.filter((x) => x === 'one') : w
  const at = short.length === 1 ? PLACES.findIndex((p) => p.has(short[0]!)) : -1
  // A bare "2" may be an amount. It is a place only where the words say so, or where no choice is a number.
  const place = said.some((x) => POINTS.has(x) || /^(?:pehl|d(?:oo|u)sr|teesr|chauth|पहल|दूसर|तीसर|चौथ)/.test(x)) || !choices.some((c) => /\p{N}/u.test(c))
  return (place && choices[at]) || text
}

const YES = new Set(['yes', 'yeah', 'yep', 'ok', 'okay', 'sure', 'approve', 'approved', 'allow', 'allowed', 'confirm', 'confirmed', 'proceed', 'agreed', 'haan', 'han', 'haa', 'ji', 'theek', 'thik', 'hai', 'hain', 'bilkul', 'kar', 'karo', 'do', 'kardo', 'bhej', 'bhejo', 'bhejdo', 'हाँ', 'हां', 'जी', 'ठीक', 'है', 'बिल्कुल', 'कर', 'दो', 'करो', 'भेज', 'भेजो', 'मंज़ूर', 'मंजूर', 'it', 'send', 'go', 'ahead', 'please', 'that', 'is', 'fine', 'do', 'press', 'the', 'button'])
const SURE = new Set(['yes', 'yeah', 'yep', 'ok', 'okay', 'sure', 'approve', 'approved', 'allow', 'confirm', 'confirmed', 'proceed', 'agreed', 'haan', 'han', 'haa', 'ji', 'theek', 'thik', 'bilkul', 'karo', 'kardo', 'bhejo', 'bhejdo', 'send', 'ahead', 'fine', 'press', 'हाँ', 'हां', 'जी', 'ठीक', 'बिल्कुल', 'करो', 'भेजो', 'भेज', 'मंज़ूर', 'मंजूर'].map((w) => w.normalize('NFC')))
const YES_ = new Set([...YES].map((w) => w.normalize('NFC')))
/** A yes and nothing else. It never allows anything: while a card waits, it only brings the card to the front. */
export function isYes(text: string): boolean {
  const w = plain(text)
  return w.length > 0 && w.length <= 7 && w.every((x) => YES_.has(x)) && w.some((x) => SURE.has(x))
}

/** Was that the coworker's own voice, coming back from the loudspeaker? `spoken` is what was read aloud in the last seconds. */
export function isEcho(heard: string, spoken: string): boolean {
  const [h, s] = [plain(heard), plain(spoken)]
  if (h.length === 0 || s.length === 0) return false
  const has = new Set(s)
  const pairs = new Set(s.slice(1).map((w, i) => `${s[i]} ${w}`))
  const share = h.filter((w) => has.has(w)).length / h.length
  // Single words are often the same by chance, so for longer pieces their order counts too.
  if (h.length < 3) return share === 1 && !isStop(heard) && !isYes(heard)
  return share >= 0.7 && h.slice(1).filter((w, i) => pairs.has(`${h[i]} ${w}`)).length / (h.length - 1) >= 0.5
}

/** One piece to read aloud, and where it stands in the written answer. */
export interface Aloud { say: string; from: number; to: number }
const MOST_ALOUD = 900
/** An answer as it is read aloud: no signs, no addresses, no tables, and not longer than one listens to. */
export function aloudParts(text: string, hindi = /\p{Script=Devanagari}/u.test(text)): Aloud[] {
  const out: Aloud[] = []
  let size = 0
  let table = false
  for (const line of text.matchAll(/[^\n]+/g)) {
    const at = line.index
    if (/^\s*\|/.test(line[0])) {
      if (!table) out.push({ say: hindi ? 'तालिका आपकी स्क्रीन पर है।' : 'The table is on your screen.', from: at, to: at + line[0].length })
      else out[out.length - 1]!.to = at + line[0].length
      table = true
      continue
    }
    table = false
    for (const s of line[0].matchAll(/[^.!?।]+(?:[.!?।]+(?=\s|$)|[.!?।](?=\S)[^.!?।]*)*[.!?।]*/g)) {
      const say = s[0].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/(?:www\.)?([^\s/)]+)\S*/g, '$1').replace(/^\s*(?:[-*•]|#{1,6}|\d+\.)\s+/, '').replace(/[*_`#>|]/g, '').replace(/\s+/g, ' ').trim()
      if (!/[\p{L}\p{N}]/u.test(say)) continue
      if (size > 0 && size + say.length > MOST_ALOUD) return [...out, { say: hindi ? 'बाकी आपकी स्क्रीन पर है।' : 'The rest is on your screen.', from: at + s.index, to: at + s.index }]
      size += say.length
      out.push({ say, from: at + s.index, to: at + s.index + s[0].length })
    }
  }
  return out
}
