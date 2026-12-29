/**
 * What ran, and what it can show. A send shows that something was sent, a new task does not show that a meeting was
 * booked. Used for what a coworker says it did (claims.ts) and for the steps of its plan (step-needs.ts).
 */
import type { About } from './claim-words'
import type { Risk } from './tools'

/** `to`: the mail addresses it went to. `about`: its details, maybe cut. */
export interface Ran { gateName: string; risk: Risk; state: string; about?: string; to?: readonly string[] }

export const groupOf = (r: Ran): string => r.gateName.split('.')[0] ?? ''
/** The person asked for a note to be taken out, and said yes to it: that is a doing, unlike a note the coworker keeps for itself. */
const forgets = (r: Ran): boolean => r.gateName === 'memory.forget'
const OF_MEMORY = /\bmemor(?:y|ies)\b|\bnotes?\b|याद|नोट/i
const NOTE_ABOUT = /\bnotes?\b[^,;.]{0,40}?\b(?:about|on|of|for|that|saying|called)\b(?:(?! and\b)[^,;.])*/gi
const OF_ELSEWHERE = /\b(?:(?:e-?)?mails?|letters?|drafts?|files?|folders?|documents?|drawings?|photos?|pictures?|events?|meetings?|appointments?|calendar|tasks?|tickets?|projects?|contacts?|reminders?|proposals?|registers?|messages?|orders?|backups?|accounts?|teams?|rows?|lists?)\b|मेल|फ़ाइल|फाइल|फोल्डर|मीटिंग|बैठक|टास्क|ऑर्डर/gi
const wordsOf = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{M}\p{N}]{4,}/gu) ?? []
/** A forgotten note shows only that this note is gone: the sentence speaks of a note or of memory, or names what the note was about, and of no other thing. */
function showsForgotten(r: Ran, words: string): boolean {
  const topic = wordsOf(/"topic"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(r.about ?? '')?.[1] ?? '')
  const said = wordsOf(words)
  const other = (words.replace(NOTE_ABOUT, 'note').match(OF_ELSEWHERE) ?? []).filter((w) => !topic.some((t) => t.startsWith(w.toLowerCase()) || w.toLowerCase().startsWith(t)))
  return other.length === 0 && (OF_MEMORY.test(words) || (topic.length > 0 && topic.filter((t) => said.includes(t)).length * 2 > topic.length))
}
/** The coworker's own order of work: a plan or a note to itself changes nothing outside. */
export const isOwnWork = (r: Ran): boolean => /^(?:plan|memory|person|results|job|team)\./.test(r.gateName) && !forgets(r)
/** Typed into a page, and not sent: nothing changed on the site. */
const onlyTyped = (r: Ran): boolean => r.risk === 'D' && /^(?:site|recipe)\./.test(r.gateName)
export const changes = (r: Ran): boolean => r.risk !== 'R' && !isOwnWork(r) && !forgets(r) && !onlyTyped(r)
/** Behind these can be anything: a web form, a program on the PC, a tool the firm added. */
const ANYTHING: readonly string[] = ['added', 'apps', 'forms', 'page', 'site', 'recipe', 'browser']
/** What each group of Forge's own tools has to do with. A group that is not here may be new, and then it is believed. */
const ABOUT: Readonly<Record<string, RegExp>> = {
  mail: /mail|draft/i, mailbox: /mail|draft|letter|repl|label/i, mailwatch: /mail|answer|repl|\bwait/i, calendar: /calendar|event|meeting|invit|remind|call|visit|appointment/i, schedules: /schedul|remind|repeat/i, tasks: /task|status|due date|deadline|remind|name|record|\bas (?:done|complete|closed)/i, projects: /project|status|deadline|due date|name|record/i,
  tickets: /ticket|status|record|\bas (?:done|complete|closed)/i, proposals: /proposal|status|file|pdf|document|letter|record|\bas sent/i, chats: /messag|chat/i, social: /post|repl|comment|draft/i, contacts: /contact|name|record/i, drive: /file|folder|document|drawing|name|drive/i, onedrive: /file|folder|document|drawing|sheet|report|name|drive|sharepoint|version/i, autodesk: /file|folder|document|drawing|version|issue|comment|name|autodesk/i,
  files: /file|folder|document|name|report/i, pc: /file|folder|document|drawing|photo|name|report/i, docs: /file|document|sheet|workbook|excel|word|pdf|presentation|slide|deck|letter|report/i, pdf: /file|document|pdf|letter|report|presentation/i,
  standing: /remind|note|schedul/i, board: /\bboard|\bcards?\b/i, library: /\blearn/i, registers: /regist|\blist|\brows?\b|record/i,
  remarks: /comment|remark|tracked change|file|document|word|letter|report/i, tables: /table|list|sheet|workbook|excel|file/i, undo: /file|folder|document|name|version|back/i, computers: /computer|pc\b/i,
  watch: /\bwatch|remind|repeat|\blook|\btell|notif|\bpages?\b/i, skills: /skill/i, knowledge: /knowledge|note|record/i, coworkers: /coworker/i, pictures: /picture|image/i, payments: /payment/i,
}
/** Nobody can say from outside what such a step did, so it may be what is spoken of. */
export const mayBeAny = (r: Ran): boolean => ANYTHING.includes(groupOf(r)) || !(groupOf(r) in ABOUT)
/** These know their step by plain words such as "look", "wait" and "back", which stand in any sentence and name no thing. */
const BY_PLAIN_WORDS: readonly string[] = ['watch', 'mailwatch', 'undo']
const THINGS: readonly RegExp[] = [...Object.entries(ABOUT).filter(([group]) => !BY_PLAIN_WORDS.includes(group)).map(([, t]) => t), /\bwatch/i]
/** Does the sentence name anything that Forge's own tools have to do with? */
export const namesAThing = (words: string): boolean => THINGS.some((t) => t.test(words))
/** Has this step anything to do with the thing the words speak of? */
export const fits = (r: Ran, words: string): boolean => mayBeAny(r) || ABOUT[groupOf(r)]!.test(words)

const TAKES_AWAY = /\.(?:[\w-]*(?:delete|remove|bin|cancel|archive|trash|clear)[\w-]*)$/
export const takesAway = (r: Ran): boolean => r.risk === 'X' || (r.risk === 'C' && (TAKES_AWAY.test(r.gateName) || mayBeAny(r)))
export const makesFile = (r: Ran): boolean => changes(r) && r.risk !== 'X' && fits(r, 'file document')
export const books = (r: Ran): boolean => changes(r) && (['calendar', 'schedules', 'standing'].includes(groupOf(r)) || mayBeAny(r))

const PAID = /\bpa(?:id|y)\b|payment|भुगतान|पेमेंट/i
const TO_DRIVE = /upload|share|अपलोड|शेयर|साझा/i
const CANCEL = /cancel|called off|radd|रद्द|कैंस/i
const BOOK = /book|reserve|schedul|postpone|prepone|tay\b|बुक|आरक्षित|शेड्यूल|तय|स्थगित/i

/** A draft in the mailbox is a letter that was written, but no file. */
const DRAFTED = (r: Ran, words: string): boolean => r.gateName === 'mailbox.draft' && /letter|mail|draft|repl|notice/i.test(words) && !/excel|spreadsheet|\bword\b|\bpdf|slide|presentation/i.test(words)

const endsReminder = (r: Ran, words: string): boolean => r.gateName === 'standing.change' && /remind/i.test(words)

/** Can this step be what is claimed? `verb`: what is said to be done. `words`: the whole sentence, its things in English. */
export function canShow(r: Ran, about: About, verb: string, words: string): boolean {
  if (about === 'sent') return (r.risk === 'S' && (!PAID.test(verb) || mayBeAny(r))) || (TO_DRIVE.test(verb) && changes(r) && ['drive', 'onedrive'].includes(groupOf(r)))
  if (forgets(r)) return (about === 'deleted' || (about === 'changed' && /remov|delet|eras|clear|forg[eo]t|taken|took|wip/i.test(verb))) && showsForgotten(r, words)
  if (about === 'deleted') return takesAway(r) || endsReminder(r, words)
  if (about === 'file') return makesFile(r) || DRAFTED(r, words) || (/attach/i.test(verb) && r.risk === 'S')
  if (CANCEL.test(verb)) return takesAway(r) || endsReminder(r, words) || (r.gateName === 'mailwatch.stop' && fits(r, words))
  // A reminder is set for a day too, but it books no meeting.
  if (BOOK.test(verb)) return books(r) && (groupOf(r) !== 'standing' || fits(r, words))
  return changes(r) && (fits(r, words) || !namesAThing(words))
}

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
