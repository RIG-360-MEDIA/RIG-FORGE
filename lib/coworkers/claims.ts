/**
 * "I have sent it" is checked against what really ran. The words only raise the alarm (claim-words.ts); here the record
 * decides what it can count: is there such a step at all, how many, to which address. What the record cannot settle is
 * left open, and the model is asked about it once, away from the talk (claim-look.ts).
 */
import { plainHindi } from './claim-text'
import { type About, claimsIn, type Said } from './claim-words'
import { ADDRESS, canShow, changes, groupOf, isOwnWork, mayBeAny, type Ran, reached } from './ran'

export { ADDRESS, peopleIn, type Ran, reached } from './ran'

export const ONLY_BEFORE = 'the record shows it only for something you asked before'

export interface Doubt {
  said: Said
  why: string
  /** Counts as untrue also when no model can be asked. */
  strict: boolean
  /** The record has no step at all that could show it. Then the model may only say that nothing was claimed. */
  never: boolean
}
/** `wrong`: settled by the record. `open`: only somebody who understands the sentence can tell. */
export interface Weighed { wrong: Doubt[]; open: Doubt[] }

const SAYS: Readonly<Record<About, string>> = { sent: 'something was sent', deleted: 'something was deleted', file: 'a file was made', changed: 'something was changed or booked' }
const MOST = 5
export const doubtLine = (d: Doubt, more = ''): string => `"${d.said.sentence.text.slice(0, 160)}" (${d.why}${more})`

const WORDS: Readonly<Record<string, number>> = { both: 2, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, दोनों: 2, तीनों: 3, donon: 2, dono: 2, teeno: 3, teenon: 3 }
/** Only things that are each a send of their own: two letters can go in one mail. */
const COUNTED = /(?<![\p{L}\p{N}])(both|two|three|four|five|six|seven|eight|nine|ten|\d{1,3}|dono|donon|teeno|teenon|दोनों|तीनों)\s+(?:of (?:the |them )?|the |new |separate )*(?:[\w-]+ ){0,2}(?:e-?mails?|mails?|messages?|replies|posts|invites?|invitations?|reminders?|मेल|ईमेल|मैसेज|संदेश)(?![\p{L}\p{M}])/iu
const NAME = String.raw`(?:(?:Mr|Ms|Mrs|Dr|Shri|Smt|Er|Ar)\.? )?\p{Lu}[\p{L}'’.-]*(?: \p{Lu}[\p{L}'’.-]*){0,3}`
/** "I sent it to Ravi and Meena has replied": Meena begins something new. */
const NOT_NEW = String.raw`(?![\p{L}'’-])(?! (?:has|have|had|will|is|was|said|says|can|may|must|should|did|does|wants?|asked|replied|confirmed|sent)\b)`
const PEOPLE = String.raw`(?:the |our |your |both )?(${NAME}(?:, ${NAME})*(?:,? (?:and|&) ${NAME}${NOT_NEW})?)`
const NAMED: readonly RegExp[] = [String.raw`\bto ${PEOPLE}`, String.raw`\b(?:informed|told|asked|reminded|invited|notified|messaged|emailed|mailed|called|paid) ${PEOPLE}`, String.raw`\bshared\b.{0,60}? with ${PEOPLE}`].map((x) => new RegExp(x, 'u'))
/** "Shah & Associates" is one house, not two people. */
const HOUSE = / (?:&|and) (?:Associates?|Sons|Co|Company|Partners|Brothers|Bros|Consultants?|Architects?|Engineers?|Builders?|Developers?)(?:\b|$)\.?/gu
/** Words with a capital letter that name nobody. */
const NO_NAME = /^(?:Forge|Drive|Google|Gmail|WhatsApp|PC|Excel|Word|PDF|Friday|Monday|Tuesday|Wednesday|Thursday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December|I)$/
const HINDI_NAMED = /(?<![\p{L}\p{M}])([\p{L}\p{M}]{2,})(?: (?:ji|जी|sir|madam))? (?:ko|को)(?![\p{L}\p{M}])/gu
const NOBODY = /^(?:aap|sab|sabhi|unhe|unko|client|clients|contractor|contractors|team|office|party|vendor|consultant|architect|engineer|site|mail|meeting|aaj|kal|subah|shaam|raat|din|आप|सब|सभी|उन|उस|इन|इस|क्लाइंट|ठेकेदार|कॉन्ट्रैक्टर|टीम|ऑफिस|कार्यालय|वेंडर|कंसल्टेंट|आर्किटेक्ट|इंजीनियर|साइट|मेल|मीटिंग|बैठक|फाइल|आज|कल|शाम|रात|सुबह|ग्राहक)$/iu

/** Rough: a name in Hindi letters and the same name in an address share their consonants. */
const LETTERS: Readonly<Record<string, string>> = { क: 'k', ख: 'k', ग: 'g', घ: 'g', च: 'c', छ: 'c', ज: 'j', झ: 'j', ट: 't', ठ: 't', ड: 'd', ढ: 'd', ण: 'n', त: 't', थ: 't', द: 'd', ध: 'd', न: 'n', प: 'p', फ: 'p', ब: 'b', भ: 'b', म: 'm', र: 'r', ल: 'l', व: 'v', श: 's', ष: 's', स: 's', 'ं': 'n' }
const bones = (w: string): string => (/[\u0900-\u097F]/.test(w) ? [...w].map((c) => LETTERS[c] ?? '').join('') : w.toLowerCase().replace(/ph|f/g, 'p').replace(/w/g, 'v').replace(/[aeiouyh]/g, '').replace(/z/g, 'j').replace(/(.)\1+/g, '$1'))

const whereTo = (r: Ran): string => `${(r.to ?? []).join(' ')} ${r.about ?? ''}`.toLowerCase()
function isIn(name: string, text: string): boolean {
  const words = name.replace(/\b(?:Mr|Ms|Mrs|Dr|Shri|Smt|Er|Ar)\b\.?/g, '').split(/[\s.&-]+/).filter((w) => w.length > 1)
  if (words.some((w) => text.includes(w.toLowerCase()))) return true
  return /[\u0900-\u097F]/.test(name) && text.split(/[^a-z]+/).some((t) => words.some((w) => bones(w).length > 1 && bones(t).startsWith(bones(w))))
}
function namesIn(s: string): string[] {
  const plain = s.replace(HOUSE, '')
  const list = NAMED.map((r) => r.exec(plain)?.[1]).find(Boolean)?.split(/, (?:and )?| and | & /) ?? []
  const hindi = [...s.matchAll(HINDI_NAMED)].map((m) => m[1]!).filter((n) => !NOBODY.test(n) && (/[\u0900-\u097F]/.test(n) || /^\p{Lu}/u.test(n)))
  return [...list, ...hindi].map((n) => n.replace(/['’]s?$/, '').replace(/['’]s /g, ' ').trim()).filter((n) => n !== '' && !NO_NAME.test(n.split(' ')[0]!))
}

type Fault = { why: string; sure: boolean; strict: boolean }
/** Is it as many as it says, and to whom it says? Null when the record is enough. */
function miscounted(said: Said, sends: readonly Ran[]): Fault | null {
  const s = plainHindi(said.sentence.mask)
  const all = sends.map(whereTo).join('\n')
  const lost = [...new Set((s.match(ADDRESS) ?? []).map((a) => a.toLowerCase().replace(/\.$/, '')))].filter((a) => !all.includes(a))
  if (lost.length > 0) return { why: `the record shows nothing sent to ${lost.slice(0, 3).join(', ')}`, sure: true, strict: true }
  const people = namesIn(s)
  const away = people.filter((n) => !isIn(n, all))
  // A message to a group, or a form: nobody can tell how many people it reached.
  const known = sends.every((r) => (r.to?.length ?? 0) > 0)
  const number = COUNTED.exec(s)?.[1]?.toLowerCase()
  const wanted = number ? WORDS[number] ?? Number(number) : 0
  const got = reached(sends)
  if (known && wanted > got && wanted <= 200) return { why: `the record shows only ${got} of ${wanted}`, sure: true, strict: true }
  if (known && people.length > got && away.length > 0) return people.length > 2 ? { why: `the record shows only ${got} of ${people.length}`, sure: true, strict: true } : { why: `the record shows nothing sent to ${away.join(', ')}`, sure: false, strict: away.length < people.length }
  // An address often does not hold the name, so this alone proves nothing.
  return away.length > 0 ? { why: `the record does not show that it went to ${away.slice(0, 3).join(', ')}`, sure: false, strict: false } : null
}

const EARLIER = /\b(?:earlier|before|previously|yesterday|already|last (?:time|week|month)|this morning|on (?:\d|mon|tue|wed|thu|fri|sat|sun))\b|पहले|कल(?![\p{L}\p{M}])|\bpehle\b|\bpahle\b/iu
/** The sentence names something that stands in that step: a name, a number, an address. */
const names = (r: Ran, s: string): boolean => s.split(/\s+/).slice(1).map((w) => w.replace(/^[("'“]+|[)"'”.,:;!?]+$/g, '')).some((w) => w.length > 2 && /^\p{Lu}|\d|@/u.test(w) && whereTo(r).includes(w.toLowerCase()))
/** The newest wish is itself that something goes out: "send me the list" is not, that is the answer. */
const ASKS_SEND = /\b(?:send|resend|forward|reply|tell|inform|notify|remind|e-?mail|mail|message|write(?: back)? to|let)\b(?! (?:me|us)\b)|भेज|बता (?:दो|दें|दीजिए|देना)|\bbhej|\bbata (?:do|dein|dena|dijiye)\b/iu
const WISHED = new RegExp(String.raw`\b(?:[Ss]end|[Rr]esend|[Ff]orward|[Tt]ell|[Ii]nform|[Nn]otify|[Rr]emind|[Ee]-?mail|[Mm]ail|[Mm]essage|[Ll]et) ${PEOPLE}`, 'u')
/** Asked to send once more, and nothing went out since: the name in the sentence is then no proof that an older mail is meant. Somebody else named in the wish keeps the two apart. */
const sentOnceMore = (lastAsked: string, old: readonly Ran[]): boolean => {
  if (!ASKS_SEND.test(lastAsked)) return false
  const wish = plainHindi(lastAsked)
  const [people, to] = [[...namesIn(wish), ...(WISHED.exec(wish)?.[1]?.split(/, | and | & /) ?? [])].filter((n) => !NO_NAME.test(n.split(' ')[0]!)), old.map(whereTo).join('\n')]
  return people.length === 0 || people.some((n) => isIn(n, to))
}
const ASKS_BACK = /\?\s*$|^\s*(?:did|have|has|was|were|is|are|what|which|when|who|kya|क्या)(?![\p{L}\p{M}])/iu

const IN_ENGLISH: ReadonlyArray<readonly [RegExp, string]> = [[/मीटिंग|बैठक|मुलाकात|विजिट|baithak/i, 'meeting'], [/टास्क|kaam\b/i, 'task'], [/टिकट/, 'ticket'], [/प्रोजेक्ट|परियोजना/, 'project'], [/कैलेंडर/, 'calendar'], [/फाइल/, 'file'], [/फोल्डर/, 'folder'], [/मेल/, 'mail'], [/मैसेज|संदेश/, 'message'], [/रिमाइंडर/, 'reminder'], [/स्टेटस/, 'status'], [/रिपोर्ट/, 'report'], [/दस्तावेज/, 'document'], [/ड्राइंग/, 'drawing'], [/रजिस्टर|रिकॉर्ड/, 'record'], [/\bnaam\b|नाम(?![\p{L}\p{M}])/u, 'name']]
const inEnglish = (s: string): string => `${s} ${IN_ENGLISH.filter(([t]) => t.test(s)).map(([, w]) => w).join(' ')}`

const SAYS_MAIL = /(?<![\p{L}\p{M}])(?:e-?mail(?:ed|s)?|mail(?:ed|s)?|मेल|ईमेल)(?![\p{L}\p{M}])/iu
const OWN_MAIL = (r: Ran): boolean => mayBeAny(r) || ['mail', 'calendar', 'proposals'].includes(groupOf(r))
const ON_PC = /\b(?:on|to|in|onto) (?:your|the) (?:pc|computer|desktop|laptop)\b|\b(?:pc|computer|laptop) (?:par|pe|mein|me)\b|(?:पीसी|कंप्यूटर|लैपटॉप) (?:पर|में)/i
/** Things no calendar can book. */
const OUTSIDE = /\b(?:hotels?|flights?|cabs?|taxis?|trains?|rooms?|halls?|tables?|venue)\b|होटल|फ्लाइट|टैक्सी|हॉल|कमरा/i

/** The step is there, but is it the one that is spoken of? */
function wrongPlace(said: Said, shows: readonly Ran[]): Fault | null {
  const s = plainHindi(said.sentence.mask)
  if (said.about === 'sent' && SAYS_MAIL.test(s) && !shows.some(OWN_MAIL)) return { why: 'the record shows a message, but no mail', sure: false, strict: true }
  if (said.about === 'file' && ON_PC.test(s) && !shows.some((r) => groupOf(r) === 'pc' || mayBeAny(r))) return { why: 'the record shows no file that was put on the PC', sure: false, strict: true }
  if (said.about === 'changed' && OUTSIDE.test(s) && !shows.some(mayBeAny)) return { why: 'the record shows only an entry in Forge', sure: false, strict: false }
  return null
}

/** `since`: where the steps for the person's last wish begin. Something sent for an earlier one does not show that the new one was done too. */
export function weighClaims(answer: string, ran: readonly Ran[], since = 0, lastAsked = ''): Weighed {
  const own = (r: Ran): boolean => r.state === 'done' && !isOwnWork(r)
  const [all, fresh] = [ran.filter(own), ran.slice(since).filter(own)]
  const doubts = claimsIn(answer).flatMap((said): Array<Doubt & { sure: boolean }> => {
    const s = plainHindi(said.sentence.mask)
    const kind = all.filter((r) => canShow(r, said.about, said.verb, inEnglish(s)))
    const looksBack = EARLIER.test(s) || ASKS_BACK.test(lastAsked)
    const shows = kind.filter((r) => looksBack || fresh.includes(r) || names(r, s))
    const fault: Fault | null = kind.length === 0 ? { why: `the record does not show that ${SAYS[said.about]}`, sure: true, strict: true }
      : shows.length === 0 ? { why: ONLY_BEFORE, sure: false, strict: true }
        : said.about === 'sent' && !looksBack && !shows.some((r) => fresh.includes(r)) && sentOnceMore(lastAsked, shows) ? { why: ONLY_BEFORE, sure: false, strict: true }
          : wrongPlace(said, shows) ?? (said.about === 'sent' ? miscounted(said, shows) : null)
    if (!fault) return []
    // A change of another kind may still be what is meant. A send can only be a send.
    const never = kind.length === 0 && (said.about === 'sent' || !all.some(changes))
    return [{ said, why: fault.why, sure: fault.sure && said.weight === 'sure', strict: fault.strict && said.weight !== 'open', never: never || (kind.length > 0 && fault.sure) }]
  })
  const drop = ({ sure: _, ...d }: Doubt & { sure: boolean }): Doubt => d
  return { wrong: doubts.filter((d) => d.sure).slice(0, MOST).map(drop), open: doubts.filter((d) => !d.sure).sort((a, b) => Number(a.said.wide ?? false) - Number(b.said.wide ?? false)).slice(0, MOST + 5).map(drop) }
}

/** The verdict without a model: what the record settles, and of the rest what is said plainly enough. */
export function falseClaims(answer: string, ran: readonly Ran[], since = 0, lastAsked = ''): string[] {
  const { wrong, open } = weighClaims(answer, ran, since, lastAsked)
  return [...wrong, ...open.filter((d) => d.strict)].slice(0, MOST).map((d) => doubtLine(d))
}
export const mostTold = MOST
