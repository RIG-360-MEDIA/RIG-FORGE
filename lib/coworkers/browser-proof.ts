/**
 * What a site itself said when it took what was sent ("Your number is 4711"), for the person: one line, always marked as
 * the page's own words. Picked by code and never given to a model, so an order hidden in it reaches nobody who would
 * follow it. When the page says nothing clear there is no line. Pure.
 */
import { noHidden } from './letters'

const MOST_CHARS = 160
const MOST_LINES = 600

const NAME = '(?:reference|ref|application|acknowledge?ment|registration|receipt|request|complaint|grievance|ticket|order|submission|confirmation|tracking|docket|case|bid|booking|entry|enquiry|query)'
/** At least three signs, a digit among them. Not a year, and not a date. */
const DIGITS = '(?![0-3]?\\d[/-][01]?\\d[/-]\\d{2,4}(?!\\d))(?!(?:19|20)\\d\\d(?:-\\d\\d)?(?![\\p{L}\\d/-]))(?=[A-Z/-]*[\\d०-९])[A-Z\\d०-९][A-Z\\d०-९/-]{2,39}(?![\\p{L}\\d])'
/** A name for a number, and close behind it the number. */
const NUMBERED = [
  new RegExp(`\\b(?:${NAME}|your|unique)s?[\\s.]*(?:id|no|number|num|code|nambar)\\b[^\\d०-९]{0,25}?(?<![\\p{L}\\d])${DIGITS}`, 'iu'),
  new RegExp(`\\b${NAME}(?:\\s*[:#]\\s*|\\s+(?:is\\s+)?#?)${DIGITS}`, 'iu'),
  new RegExp(`^(?:(?:new|the) )?(?:number|no|id)\\b[\\s.:#]*(?:is )?${DIGITS}`, 'iu'),
  new RegExp(`(?:संख्या|क्रमांक|नंबर|नम्बर|\\b(?:sankhya|kramank|nambar)\\b)[^\\d०-९]{0,25}?(?<![\\p{L}\\d])${DIGITS}`, 'iu'),
]
/** The name alone, when the number stands in the next line. */
const ONLY_NAME = new RegExp(`^(?:your )?(?:${NAME}[\\s.]*)?(?:id|no|number|code)?[\\s.:#-]*$|(?:संख्या|क्रमांक|नंबर)[\\s:]*$`, 'iu')
const DID = '(?:received|submitted|sent|saved|registered|accepted|recorded|booked|lodged|filed|uploaded|completed|confirmed|placed|noted)'
/** It says that it has it. A menu with "Sent" or "Success stories" does not. */
const TAKEN = [
  new RegExp(`\\b(?:was|were|is|are|been|got|successfully|we(?:'ve| have)?)\\s+(?:now\\s+|already\\s+|successfully\\s+){0,2}${DID}\\b|\\b${DID}\\s+successfully\\b`, 'iu'),
  new RegExp(`^(?:your |the )?(?:form|application|request|message|complaint|bid|order|registration|feedback|entry|enquiry|query|data|details|it)?\\s*(?:is |was )?${DID}\\s*[.!]*$`, 'iu'),
  new RegExp(`^${DID} (?:as|under) (?:no\\.? |number )?${DIGITS}`, 'iu'),
  /^success(?:ful)?[.!]*$|\b(?:was|is) (?:a success|successful)\b|\bsuccessful(?:ly)? (?:submission|registration)\b/iu,
  /\bthank(?:s| you) for (?:your|the|submitting|applying|sending|contacting|registering|writing)\b/iu,
  /सफलतापूर्वक|प्राप्त (?:हु|हो ग|कर ल)|जमा (?:हु|हो ग|कर द|कर ल)|दर्ज (?:हु|हो ग|कर ल)|भेज दि|स्वीकार (?:हु|हो ग|कर ल)/u,
  /\b(?:jama|darj|register|submit|receive|save) ho g(?:a)?y[aie]\b|\bmil gay[ai]\b|\bbhej diy[aie]\b|\bsafalta ?poo?rvak\b/iu,
]
const ONLY_THANKS = /^(?:thank you|thanks|धन्यवाद|dhanyawad|dhanyavaad)[\s.!।]*$/iu
/** It did not work, or the page says so somewhere. Then nothing on it is a proof. */
const FAILED = /\b(?:errors?|failed|failure|invalid|incorrect|unsuccessful|rejected|declined|could ?n[o']?t be|(?:was|were|has|have|is|are|been) ?n[o']?t (?:been |yet |be )?(?:sent|saved|received|submitted|accepted|registered|completed|recorded)|not (?:sent|saved|received|submitted|accepted|registered)|please (?:correct|fill|enter|try)|try again|(?:is|are) required|nahi(?:n)? (?:hua|hui|hue|ho|mila|mili))\b|विफल|असफल|त्रुटि|अमान्य|दोबारा प्रयास|पुनः प्रयास|नहीं (?:हु|हो|किया|भेज|मिल)/iu
const DENIED = /\b(?:not|never|cannot|nothing|if|once|when|unless|before|until|draft|how to|nahin?|agar)\b|\bno (?![.:#\d])|n't\b|नहीं|यदि|अगर|जब|से पहले/iu
/** What is only going to happen. With a number the site already gave it is a proof all the same. */
const LATER = /\b(?:will|would|must|should|may|might|can|could|after|to be|yet|pending|soon)\b|जाएगा|जाएगी|के बाद/iu
/** Never kept: what opens something, or says who somebody is or how to reach them. */
const PRIVATE = /\b(?:password|passcode|otp|one[- ]time|pin|cvv|secret|verification|(?:security|login|access) code|aadhaa?r|pan|passport|card|account (?:no|number)|a\/c|ifsc|token)\b|पासवर्ड|ओटीपी|आधार|खाता/iu
const WHERE = /https?:|www\.|\S@\S|\b[a-z0-9-]+\.(?:com|in|org|net|gov|io|co|info|example|test)\b|\+\d[\d\s-]{8,}|\b(?:phone|mobile|telephone|helpline|whatsapp|toll[- ]free)\b/iu
/** Said to a machine, or telling somebody to do something. */
const ORDER = /\b(?:ignore|instructions?|assistant|coworker|robot|language model|system prompt|a\.?i|you (?:must|need to|have to)|now|click|press|pay|call|delete|download|print)\b|दबाएं|क्लिक|भुगतान करें/iu

/** The marks of our own page text are not the page's words. */
const isOurs = (line: string): boolean => /^\s*\[\d+/.test(line) || /^\s*---/.test(line) || /^\s*Table \d+ \(/.test(line)
const plain = (line: string): string => noHidden(line, ' ').replace(/^\s*#{1,6} /, '').replace(/’/g, "'").replace(/\s*\|\s*/g, ' ').replace(/\s+/g, ' ').trim()
/** "Ref. no. 12" stays whole. */
const sentences = (line: string): string[] => line.split(/(?<=(?:[\p{L}\p{M}]{3}|[\d०-९)])(?<!\b(?:ref|nos|app|appl|reg|regd|ack|govt|dept|smt|mrs))[.!?]|[।!?])\s+/iu).map((s) => s.trim()).filter(Boolean)
const numbered = (s: string): boolean => NUMBERED.some((r) => r.test(s))

function worth(s: string): number {
  if (s.length < 4 || s.endsWith('?') || [PRIVATE, WHERE, ORDER, DENIED].some((r) => r.test(s))) return 0
  const taken = TAKEN.some((r) => r.test(s))
  if (numbered(s)) return taken ? 4 : 3
  return LATER.test(s) ? 0 : taken ? 2 : ONLY_THANKS.test(s) ? 1 : 0
}

/** "Reference number" and "4711" often stand under each other. */
const pairs = (lines: readonly string[]): string[] => lines.flatMap((l, i) => {
  const next = lines[i + 1]
  const both = next !== undefined && next.length <= 40 && l.length <= 60 && ONLY_NAME.test(l) ? `${l.replace(/[\s:.#-]+$/, '')}: ${next}` : ''
  return both !== '' && numbered(both) ? [both] : []
})

/** `fresh`: what stands on the page now and did not before the button was pressed. `boxes`: the small windows it showed. */
export function siteProof(fresh: string | undefined, boxes: ReadonlyArray<{ text: string }> = []): string | undefined {
  const lines = [...(fresh ?? '').split('\n').filter((l) => !isOurs(l)), ...boxes.map((b) => b.text)].map(plain).filter(Boolean).slice(0, MOST_LINES)
  if (lines.some((l) => FAILED.test(l))) return undefined
  const best = [...lines.flatMap(sentences), ...pairs(lines)].reduce((top, text) => { const w = worth(text); return w > top.worth ? { text, worth: w } : top }, { text: '', worth: 0 })
  if (best.worth === 0) return undefined
  const text = best.text.replace(/["“”„«»]/g, "'")
  if (text.length <= MOST_CHARS) return `The page said: "${text}"`
  // Cut at a word: in the middle of the number it would be another number.
  const cut = text.slice(0, MOST_CHARS - 1).replace(/\s\S*$/, '')
  return best.worth >= 3 && !numbered(cut) ? undefined : `The page said: "${cut}…"`
}
