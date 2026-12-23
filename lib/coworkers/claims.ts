/**
 * "I have sent it" is checked against what really ran. Plain patterns, English and Hindi, sentence by sentence. Only
 * what the coworker says about its own doing counts: "the client sent" or "was sent on 3 May by them" is not a claim.
 * The same knowledge of what shows what is used for a step of the plan that is marked as done, and for "finished when".
 */
import type { Risk } from './tools'

/** `to`: the mail addresses it went to. `about`: its details, maybe cut. */
export interface Ran { gateName: string; risk: Risk; state: string; about?: string; to?: readonly string[] }
interface Family { says: string; tests: readonly RegExp[]; holds: (r: Ran, sentence: string) => boolean }

const THING = String.raw`(?:e-?mails?|mails?|messages?|letters?|repl(?:y|ies)|posts?|invit(?:e|es|ation|ations)|proposals?|forms?|requests?|reminders?|files?|documents?|reports?)`
const PAPER = String.raw`(?:files?|documents?|sheets?|spreadsheets?|workbooks?|excel|word|pdf|presentations?|slides?|decks?|letters?|reports?)`
const ENTRY = String.raw`(?:tasks?|tickets?|projects?|calendar|events?|meetings?|reminders?|folders?|files?|names?|records?|contacts?|status|due dates?)`
const mine = (verbs: string, thing = ''): RegExp => new RegExp(String.raw`\bI(?:'ve|’ve| have)?(?: now| already| just| also| successfully){0,2} (?:${verbs})\b${thing ? String.raw`[^.!?\n]{0,60}?\b${thing}\b` : ''}`, 'i')
const passive = (verbs: string, thing: string): RegExp => new RegExp(String.raw`^(?:done[.:,!]? )?(?:the |your |all |both |that )?(?:[\w-]+ ){0,4}${thing}(?: [\w@.-]+){0,6} (?:has|have) (?:now |already |just |successfully )?been (?:successfully )?(?:${verbs})\b`, 'i')
const bare = (verbs: string, thing: string): RegExp => new RegExp(String.raw`^(?:done[.:,!]? )?(?:(?:${verbs}) (?:the|your|to|it|them|both|all)\b|(?:the |your )?${thing} (?:${verbs})(?: to\b|[.!]?$))`, 'i')
/** "… and booked the meeting": the second half of a sentence that began with "I have". */
const second = (verbs: string, thing: string): RegExp => new RegExp(String.raw`\bI(?:'ve|’ve| have)\b[^.!?\n]{0,120}?\band (?:have )?(?:${verbs})\b[^.!?\n]{0,60}?\b${thing}\b`, 'i')

const group = (r: Ran): string => r.gateName.split('.')[0] ?? ''
const changes = (r: Ran): boolean => r.risk !== 'R'
/** Behind these can be anything: a web form, a program on the PC, a tool the firm added. */
const ANYTHING = ['added', 'apps', 'forms', 'page', 'browser']
/** What each group of Forge's own tools has to do with. A group that is not here may be new, and then it is believed. */
const ABOUT: Readonly<Record<string, RegExp>> = {
  mail: /mail|draft/i, calendar: /calendar|event|meeting|invit|remind|call/i, schedules: /schedul|remind|repeat/i, tasks: /task|status|due date|remind|name|record/i, projects: /project|status|deadline|due date|name|record/i,
  tickets: /ticket|status|record/i, proposals: /proposal|status|file|pdf|document|letter|record/i, chats: /messag|chat/i, social: /post|repl|comment|draft/i, contacts: /contact|name|record/i, drive: /file|folder|document|name/i,
  files: /file|folder|document|name|report/i, pc: /file|folder|document|name|report/i, docs: /file|document|sheet|workbook|excel|word|pdf|presentation|slide|deck|letter|report/i, pdf: /file|document|pdf|letter|report|presentation/i,
  tables: /table|list|sheet|workbook|excel|file/i, undo: /file|folder|document|name|version|back/i, computers: /computer|pc\b/i,
  watch: /\bwatch|remind|repeat|\blook|\btell|notif|\bpages?\b/i, skills: /skill/i, knowledge: /knowledge|note/i, coworkers: /coworker/i, pictures: /picture|image/i, payments: /payment/i,
}
/** Has this step anything to do with the thing the sentence speaks of? */
const fits = (r: Ran, words: string): boolean => ANYTHING.includes(group(r)) || !(group(r) in ABOUT) || ABOUT[group(r)]!.test(words)
const TAKES_AWAY = /\.(?:[\w-]*(?:delete|remove|bin|cancel|archive|trash|clear)[\w-]*)$/

const SENT = 'sent|emailed|mailed|posted|published|submitted|shared'
const CHANGED = 'updated|changed|moved|renamed|booked|scheduled|rescheduled|assigned|closed|added|set up'
const sent: Family = { says: 'something was sent', tests: [mine(SENT), passive(SENT, THING), bare(SENT, THING), second(SENT, THING), /(?:भेज|पोस्ट कर|जमा कर)\s*(?:दिया|दी|दिए|दिये|चुका|चुकी)/u, /\b(?:bhej|post kar|submit kar)\s*(?:diya|di|diye|chuka|chuki)\b/i], holds: (r) => r.risk === 'S' }
const FAMILIES: readonly Family[] = [
  sent,
  { says: 'something was deleted', tests: [mine('deleted|removed|binned', ENTRY), passive('deleted|removed', ENTRY), second('deleted|removed|binned', ENTRY), /(?:हटा|मिटा|डिलीट कर)\s*(?:दिया|दी|दिए|दिये)/u, /\b(?:hata|mita|delete kar)\s*(?:diya|di|diye)\b/i], holds: (r) => r.risk === 'X' || (r.risk === 'C' && (TAKES_AWAY.test(r.gateName) || ANYTHING.includes(group(r)) || !(group(r) in ABOUT))) },
  { says: 'a file was made', tests: [mine('made|created|prepared|generated|saved|built|drafted|written', PAPER), passive('made|created|prepared|generated|saved', PAPER), second('made|created|prepared|generated|saved', PAPER), /(?:फ़?ाइल|दस्तावेज़?|शीट|रिपोर्ट)[^।\n]{0,40}(?:बना|तैयार कर)\s*(?:दिया|दी|दिए)/u, /\b(?:file|sheet|report|document)\b[^.\n]{0,40}\b(?:bana|taiyar kar|tayyar kar)\s*(?:diya|di|diye)\b/i], holds: (r) => changes(r) && r.risk !== 'X' && fits(r, 'file document') },
  { says: 'something was changed or booked', tests: [mine(CHANGED, ENTRY), passive('updated|changed|moved|renamed|booked|scheduled|assigned|closed|added', ENTRY), second(CHANGED, ENTRY)], holds: (r, s) => changes(r) && fits(r, s) },
]

const NOT_YET = /\b(?:not|never|cannot|unable|without|waiting|pending|once|if|when|unless|until|before|will|would|should|could|can|to be|nothing|none|no)\b|n['’]t\b|नहीं|नही\b|\bnah?in?\b/i
const NOT_IN_IT = /\b(?:not|never)\b|n['’]t\b|नहीं|नही\b|\bnah?in?\b/i
const POLITE = /\b(?:can|could|would like to|(?:am )?(?:happy|glad|pleased) to) (?:now |also )?(?:confirm|say|tell you|report)(?: that)?\b/gi
/** "Sent to you for your yes" is a card that waits, not a send. */
const FOR_YES = /^[^.!?]{0,60}\b(?:to you\b|for (?:your )?(?:approval|yes|ok|okay|review|confirmation))/i
const NOTHING_AFTER = /^\s*(?:nothing|none|no one|nobody|no)\b/i

/** Is it said as something that was done? What comes before counts only within its own part of the sentence. */
function claimed(s: string, test: RegExp): boolean {
  const m = test.exec(s)
  if (!m) return false
  const before = s.slice(0, m.index).split(/[,;:–—]|\b(?:but|and|so|then|however)\b|लेकिन|मगर/i).at(-1)!.replace(POLITE, '')
  const after = s.slice(m.index + m[0].length)
  return !NOT_YET.test(before) && !NOT_IN_IT.test(m[0]) && !NOTHING_AFTER.test(after) && !FOR_YES.test(after)
}

const WORDS: Readonly<Record<string, number>> = { both: 2, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, दोनों: 2, तीनों: 3 }
/** Only things that are each a send of their own: two letters can go in one mail. */
const COUNTED = /\b(both|two|three|four|five|six|seven|eight|nine|ten|\d{1,3})\s+(?:of (?:the |them )?|the |new |separate )*(?:[\w-]+ ){0,2}(?:e-?mails|mails|messages|replies|posts|invites|invitations|reminders)\b/i
const NAME = String.raw`(?:(?:Mr|Ms|Mrs|Dr|Shri|Smt)\.? )?\p{Lu}[\p{L}'’&-]*(?: \p{Lu}[\p{L}'’&-]*){0,3}`
const NAMED = new RegExp(String.raw`\bto (${NAME}(?:, ${NAME})*(?:,? (?:and|&) ${NAME}))`, 'u')
export const ADDRESS = /[^\s@<>"'(),;:[\]]+@[^\s@<>"'(),;:[\]]+\.[a-z]{2,}/gi

/** How many people the sends reached: at least one each. */
export const reached = (sends: readonly Ran[]): number => sends.reduce((n, r) => n + Math.max(1, r.to?.length ?? 0), 0)
/** The mail addresses a send goes to: details that are an address or a list of them, not one that stands in its text. */
export function peopleIn(args: unknown): string[] {
  const found: string[] = []
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk)
    else if (typeof v === 'object' && v !== null) Object.values(v).forEach(walk)
    else if (typeof v === 'string' && v.split(/[,;]/).every((x) => /^[^<>\n]{0,80}<[^\s@<>]+@[^\s@<>]+>\s*$|^\s*[^\s@<>]+@[^\s@<>]+\s*$/.test(x))) found.push(...(v.match(ADDRESS) ?? []))
  }
  walk(args)
  return [...new Set(found.map((a) => a.toLowerCase()))]
}

/** It says more was sent than was. Null when the record is enough for what it says. */
function tooFew(s: string, sends: readonly Ran[]): string | null {
  const all = sends.map((r) => `${(r.to ?? []).join(' ')} ${r.about ?? ''}`.toLowerCase()).join('\n')
  const lost = [...new Set((s.match(ADDRESS) ?? []).map((a) => a.toLowerCase().replace(/\.$/, '')))].filter((a) => !all.includes(a))
  if (lost.length > 0) return `the record shows nothing sent to ${lost.slice(0, 3).join(', ')}`
  // A message to a group, or a form: nobody can tell how many people it reached.
  if (sends.some((r) => !r.to?.length)) return null
  const said = COUNTED.exec(s)?.[1]?.toLowerCase()
  const names = NAMED.exec(s)?.[1]?.split(/, (?:and )?| and | & /).filter(Boolean).length ?? 0
  const wanted = Math.max(said ? WORDS[said] ?? Number(said) : 0, names)
  const got = reached(sends)
  return wanted > got && wanted <= 200 ? `the record shows only ${got} of ${wanted}` : null
}

const EARLIER = /\b(?:earlier|before|previously|yesterday|already|last (?:time|week|month)|this morning|on (?:\d|mon|tue|wed|thu|fri|sat|sun))\b|पहले|कल\b|\bpehle\b|\bpahle\b/i
/** The sentence names something that stands in that step: a name, a number, an address. */
const names = (r: Ran, s: string): boolean => {
  const about = `${r.about ?? ''} ${(r.to ?? []).join(' ')}`.toLowerCase()
  return s.split(/\s+/).slice(1).map((w) => w.replace(/^[("'“]+|[)"'”.,:;!?]+$/g, '')).some((w) => w.length > 2 && /^\p{Lu}|\d|@/u.test(w) && about.includes(w.toLowerCase()))
}
const ASKS_BACK = /\?\s*$|^\s*(?:did|have|has|was|were|is|are|what|which|when|who|kya|क्या)\b/i

/**
 * What the answer says was done although no step of that kind ran to its end. `since`: where the steps after the person's
 * last message begin. Something sent for an earlier request does not show that the new one was done too.
 */
export function falseClaims(answer: string, ran: readonly Ran[], since = 0, lastAsked = ''): string[] {
  const own = (r: Ran): boolean => r.state === 'done' && !/^(?:plan|memory|person|results|job|team)\./.test(r.gateName)
  const [all, fresh] = [ran.filter(own), ran.slice(since).filter(own)]
  const sentences = answer.split(/(?<=[.!?।])\s+|\n+/).map((s) => s.replace(/^[\s\-*•\d.)#>]+/, '').replace(/[*_`]/g, '').trim()).filter((s) => s !== '' && s.length < 600)
  const found: string[] = []
  for (const f of FAMILIES) {
    for (const s of sentences) {
      if (!f.tests.some((t) => claimed(s, t))) continue
      const looksBack = EARLIER.test(s) || ASKS_BACK.test(lastAsked)
      const shows = all.filter((r) => f.holds(r, s) && (looksBack || fresh.includes(r) || names(r, s)))
      const why = shows.length > 0 ? (f === sent ? tooFew(s, shows) : null) : all.some((r) => f.holds(r, s)) ? 'the record shows it only for something you asked before' : `the record does not show that ${f.says}`
      if (why) { found.push(`"${s.slice(0, 160)}" (${why})`); break }
    }
  }
  return found
}

/** What kind of step can show that something is so. Null: any step that worked may. */
export interface Kind { does: string; none: string; holds: (r: Ran) => boolean }
const S_KIND: Kind = { does: 'sends something', none: 'nothing that was sent', holds: (r) => r.risk === 'S' }
const X_KIND: Kind = { does: 'deletes something', none: 'nothing that was deleted', holds: (r) => FAMILIES[1]!.holds(r, '') }
const B_KIND: Kind = { does: 'books something', none: 'nothing that was booked', holds: (r) => changes(r) && (['calendar', 'schedules', ...ANYTHING].includes(group(r)) || !(group(r) in ABOUT)) }
const F_KIND: Kind = { does: 'makes a file', none: 'no file that was made', holds: (r) => changes(r) && r.risk !== 'X' && fits(r, 'file document') }
const ONLY_READY = /\b(?:draft|prepare|ready to|before|ask|check|not|never|without|unless|if)\b|नहीं/i

/** The kind a line of a plan needs, for what can be told with certainty. A line about somebody else's doing needs none. */
export function kindOf(line: string): Kind | null {
  if (ONLY_READY.test(line)) return null
  if (/^(?:then )?(?:send|e-?mail|mail|post|publish|submit|invite)\b|\b(?:is|are|was|were|been|gets?|got) (?:\w+ ){0,2}(?:sent|e-?mailed|mailed|posted|published|submitted|invited)\b|\b(?:sent|e-?mailed|mailed|posted|published|submitted) to\b|^.{0,80}(?:भेजना|भेजें|भेजो|भेज दिया|भेजा गया)/iu.test(line)) return S_KIND
  if (/^(?:then )?(?:delete|bin|remove the (?:file|folder|event|task))\b|\b(?:is|are|was|were|been) (?:\w+ ){0,2}(?:deleted|binned)\b/i.test(line)) return X_KIND
  if (/^(?:then )?(?:book|schedule|set up (?:a |the )?(?:meeting|call))\b|\b(?:is|are|was|were|been) (?:\w+ ){0,2}(?:booked|scheduled)\b|\b(?:in|on) the calendar\b/i.test(line)) return B_KIND
  return null
}
/** For "finished when", where a file that must be there is named as well. */
export const kindOfEnd = (line: string): Kind | null => kindOf(line) ?? (!ONLY_READY.test(line) && new RegExp(String.raw`\b${PAPER}\b[^.]{0,60}\b(?:is|are|has been|have been) (?:\w+ ){0,2}(?:made|saved|ready|written|created|there)\b|\bsaved (?:as|in|to)\b`, 'i').test(line) ? F_KIND : null)
