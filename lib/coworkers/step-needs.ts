/**
 * What must have run before a step of the plan counts as done. The coworker says it when it writes the plan; when it does
 * not, or says "nothing" of a step that plainly orders a send, the words decide. Reading about a send is no send, and
 * "Schedule of finishes" is a paper.
 */
import { books, makesFile, type Ran, takesAway } from './ran'

export const NEEDS = ['nothing', 'send', 'book', 'delete', 'file'] as const
export type Needs = (typeof NEEDS)[number]
/** What kind of step can show that something is so. Null: any step that worked may. */
export interface Kind { does: string; none: string; holds: (r: Ran) => boolean }
const KINDS: Readonly<Record<Exclude<Needs, 'nothing'>, Kind>> = {
  send: { does: 'sends something', none: 'nothing that was sent', holds: (r) => r.risk === 'S' },
  delete: { does: 'deletes something', none: 'nothing that was deleted', holds: takesAway },
  book: { does: 'books something', none: 'nothing that was booked', holds: books },
  file: { does: 'makes a file', none: 'no file that was made', holds: makesFile },
}
const CANCEL: Kind = { does: 'cancels something', none: 'nothing that was cancelled', holds: takesAway }

const W = String.raw
/** Such a part of a line orders no send, whatever stands in it. */
const ONLY_READY = /\b(?:draft|prepare|ready to|ready for|before|ask|check|not|never|without|unless|if|whether|wait|decide|suggest|template|format)\b|नहीं|तैयार|taiyar|tayyar/i
/** Reading, looking and thinking: what was sent or booked is only the subject. */
const READS = /^(?:then |and |also |first |\d+[.)] )*(?:read|re-?read|list|find|look|see|compare|go through|sum up|summari[sz]e|review|study|open|search|note|count|collect|gather|get|make (?:a |the )?(?:list|table)|work out|calculate|understand|identify|extract|analy[sz]e|track|verify|confirm (?:that|which|whether|if)|show|tell which|padh|padho|dekh|dekho|dekhna|padhna|पढ|देख|सूची|खोज|ढूंढ)/iu
const ROLE = /^(?:the|our|all|clients?|contractors?|consultants?|vendors?|suppliers?|bidders?|owners?|engineers?|architects?|teams?|staff|office|authority|committee|builders?)$/i
/** A word with a capital letter inside a line is a name, and gets a mark, so the patterns can tell "Mail Ravi" from "Mail merge". */
const withNames = (part: string): string => part.replace(/\p{Lu}[\p{L}.]+/gu, (w, at: number) => ((at === 0 && !/^(?: \p{Lu}[\p{L}.]+){0,2} (?:has|have|got|gets|received|receives) /u.test(part.slice(w.length))) || ROLE.test(w) ? w : `§${w}`))
const A_THING = W`(?:it|them|this|that|these|those|the|a|an|all|both|each|every|our|your|his|her|their|one|two|three|four|five|\d+)`
const A_PERSON = W`(?:(?:the |our |all |all the |every )?(?:clients?|contractors?|consultants?|vendors?|suppliers?|bidders?|owners?|engineers?|architects?|teams?|staff|office|authority|committee|builders?)\b|§[\p{L}.]+(?! (?:list|address|addresses|merge|id|ids|tender|survey)\b)|everyone|him|her|them)`

/** Words that are always the order: nothing else in an office begins with "send". */
const SENDS = new RegExp(W`^(?:re-?send|send|forward|dispatch|courier|re-?submit|submit|publish|notify|inform|upload)(?! (?:list|date|log|copy)\b)\b`, 'iu')
/** These are also names of things: "Post-tender list", "Email addresses", "Share certificate". */
const MAY_SEND = [
  new RegExp(W`^(?:e-?mail|mail|post|share|message|text|invite|circulate|whats-?app|remind|file|issue|reply|respond)(?![-‑]) (?:${A_THING}\b(?! of\b)|${A_PERSON}|to\b)`, 'iu'),
  new RegExp(W`^(?:tell|write to|get back to|let) ${A_PERSON}`, 'iu'),
  /^(?:e-?mail|mail|reply|share|post)$/iu,
]
const WAS_SENT = new RegExp(W`\b(?:is|are|was|were|been|gets?|got) (?:\w+ ){0,2}(?:sent|e-?mailed|mailed|posted|published|submitted|invited|forwarded|shared|informed|uploaded)\b|\b(?:sent|e-?mailed|mailed|posted|published|submitted|forwarded|uploaded) (?:to|on)\b`, 'iu')
const PLACE_NAMED = W`(?:the |our )?(?:clients?|contractors?|consultants?|vendors?|bidders?|owners?|engineers?|architects?|teams?|site office|§[\p{L}.]+(?: §[\p{L}.]+){0,2})`
/** "Ravi has the summary" is so only when it went to them. */
const HAS_IT = new RegExp(W`^${PLACE_NAMED} (?:has|have|got|gets|has got|received|has received|have received|receives) (?:the|our|a|an|all|both|it|them|his|her|their)\b(?! (?:right|same|power|authority|time)\b)`, 'iu')
const HAS_IT_HINDI = /(?<![\p{L}\p{M}])(?:ko|को)(?: [\p{L}\p{M}]+){0,5} (?:mil|मिल) ?(?:gaya|gayi|gaye|jaye|jaaye|jaana|jana|chuka|chuki|गया|गई|गयी|गए|जाए|जाना|चुका|चुकी)/iu

const END = W`(?=\s*(?:hai|है|do|dena|dijiye|दो|देना|दीजिए|दें)?[.!।]*$)`
const HINDI_SEND = new RegExp(W`(?<![\p{L}\p{M}])(?:bhej(?:o|na|ni|e|en|iye|do)?|भेज(?:ो|ना|नी|ें|िए|िये|ा)?|(?:mail|e-?mail|message|forward|share|upload|submit|post|reply|inform|मेल|ईमेल|मैसेज|फॉरवर्ड|शेयर|अपलोड|सबमिट|जमा|सूचित) (?:kar(?:o|na|ni|e|en|iye|do)?|कर(?:ो|ना|नी|ें|िए)?)|(?:jawab|जवाब) (?:do|dena|de|दो|देना|दें|दे))${END}|भेज (?:दिया|दी)|भेजा गया`, 'iu')
const HINDI_BOOK = new RegExp(W`(?<![\p{L}\p{M}])(?:(?:book|schedule|fix|set|बुक|शेड्यूल|तय|फिक्स) (?:kar(?:o|na|ni|e|en|iye|do)?|कर(?:ो|ना|नी|ें|िए)?))${END}`, 'iu')
const HINDI_CANCEL = new RegExp(W`(?<![\p{L}\p{M}])(?:cancel|radd|रद्द|कैंसल|कैंसिल) (?:kar(?:o|na|ni|e|en|iye|do)?|कर(?:ो|ना|नी|ें|िए)?)${END}`, 'iu')
const HINDI_DELETE = new RegExp(W`(?<![\p{L}\p{M}])(?:hata(?:o|na|do)?|mita(?:o|na|do)?|हटा(?:ओ|ना|एं)?|मिटा(?:ओ|ना)?|(?:delete|डिलीट) (?:kar(?:o|na|do)?|कर(?:ो|ना|ें)?))${END}`, 'iu')

const DELETES = /^(?:delete|bin|trash|remove the (?:old |wrong |empty )?(?:files?|folders?|events?|tasks?|drafts?))\b(?! (?:list|liner|area)s?\b)|\b(?:is|are|was|were|been) (?:\w+ ){0,2}(?:deleted|binned)\b/i
const CANCELS = /^(?:cancel|call off)(?! (?:list|policy|terms)\b)\b|\b(?:is|are|was|were|been) (?:\w+ ){0,1}cancell?ed\b/i
const BOOKS = new RegExp(W`^(?:(?:book|schedule|re-?schedule|reserve|postpone|block)(?![-‑]) (?:(?:the|a|an|our|all|both|each|one|two|three|\d+)\b(?! of\b)|${A_PERSON}|(?:[\w-]+ ){0,2}(?:meetings?|visits?|calls?|slots?|review|appointments?|inspections?)\b)|set up (?:a |the |an )?(?:[\w-]+ ){0,2}(?:meeting|call|visit)\b)|\b(?:is|are|was|were|been) (?:\w+ ){0,2}(?:booked|scheduled)\b|\b(?:is|are) (?:in|on) the calendar\b|^(?:add|put) .{0,60}\b(?:in|on|to) the calendar\b`, 'iu')
/** "Letter to the client: send", "The bid: upload on the portal". */
const AFTER_COLON = /[:–—] *(?=(?:send|e-?mail|mail|submit|upload|forward|share|post|publish|book|schedule|cancel|delete|bhej|भेज)\b)/iu

/** Telling the person of the job something needs no send: the answer, a question or a request for help says it. */
const TO_THEM = /^(?:tell|inform|notify|let|remind|write to|get back to) (?:(?:the )?(?:person|user)(?! (?:from|who|responsible|in charge|at (?!(?:the |our |their )?(?:end|start|same|once)(?![\p{L}\p{M}]))\p{L}+)(?![\p{L}\p{M}]))|you|me)(?![\p{L}\p{M}'’])/iu
const BY_POST = /\b(?:by|through|via|over|on|in an?) (?:e-?mail|mail|message|whats-?app|sms|letter)\b/i

type Order = 'send' | 'book' | 'delete' | 'cancel' | null
/** What one part of a line orders, or says to be so. */
function orderIn(line: string): Order {
  const part = withNames(line)
  if (part === '' || ONLY_READY.test(part) || READS.test(part)) return null
  if (TO_THEM.test(part)) return BY_POST.test(part) ? 'send' : null
  if (SENDS.test(part) || MAY_SEND.some((t) => t.test(part)) || WAS_SENT.test(part) || HAS_IT.test(part) || HAS_IT_HINDI.test(part) || HINDI_SEND.test(part)) return 'send'
  if (DELETES.test(part) || HINDI_DELETE.test(part)) return 'delete'
  if (CANCELS.test(part) || HINDI_CANCEL.test(part)) return 'cancel'
  return BOOKS.test(part) || HINDI_BOOK.test(part) ? 'book' : null
}
/** "Read the mail and forward it to Ravi": each part is looked at by itself, and what is only read about stays that. */
function orderOf(line: string): Order {
  const plain = line.normalize('NFC').replace(/\u093C/g, '').replace(/"[^"\n]*"|“[^”\n]*”/g, ' … ').replace(/\s+/g, ' ').trim()
  const parts = plain.split(AFTER_COLON).flatMap((p) => p.split(/;|, (?:then |and )?(?=\p{Ll})|(?<![\p{L}\p{M}])(?:and then|and|then|aur|phir|और|फिर)(?![\p{L}\p{M}])/u)).map((p) => p.trim().replace(/^(?:then|also|first|finally|please|now) /i, ''))
  for (const p of parts) { const o = orderIn(p); if (o) return o }
  return null
}
const kindFor = (o: Order): Kind | null => (o === null ? null : o === 'cancel' ? CANCEL : KINDS[o])

/** `needs`: what the plan says of the step. Old plans, and a model that leaves it out, are judged by the words. */
export function kindOf(line: string, needs?: Needs): Kind | null {
  const words = orderOf(line)
  if (needs === undefined || needs === 'nothing') return kindFor(words)
  // It says "book" of "Cancel the meeting": the words know better which kind.
  return words === 'cancel' && (needs === 'book' || needs === 'delete') ? CANCEL : KINDS[needs]
}
export const readNeeds = (v: unknown): Needs | undefined => NEEDS.find((n) => n === v)
/** The plan asked for more than the words of the step do: it may have said so by mistake. */
export const WAY_OUT = (line: string): string => (orderOf(line) === null ? ' If this step needs no such thing, write the plan again and give the step needs: "nothing".' : '')

const PAPER = W`(?:files?|documents?|sheets?|spreadsheets?|workbooks?|excel|word|pdf|presentations?|slides?|decks?|letters?|reports?)`
const FILE_THERE = new RegExp(W`\b${PAPER}\b[^.]{0,60}\b(?:is|are|has been|have been) (?:\w+ ){0,2}(?:made|saved|ready|written|created|there)\b|\bsaved (?:as|in|to)\b`, 'i')
/** For "finished when", where a file that must be there is named as well. */
export const kindOfEnd = (line: string): Kind | null => kindOf(line) ?? (!/\b(?:draft|before|ask|check|not|never|without|unless|if)\b|नहीं/i.test(line) && FILE_THERE.test(line) ? KINDS.file : null)

const NAMED = new RegExp(W`\b(?:to|for|with) (?:the |our |all )?(§[\p{L}.]+(?: §[\p{L}.]+){0,3}|clients?|contractors?|consultants?|vendors?|bidders?|owners?|engineers?|architects?|teams?|staff)|([\p{L}\p{M}]+) (?:ko|को)(?![\p{L}\p{M}])`, 'giu')
const FIRST = new RegExp(W`^(?:e-?mail|mail|inform|notify|remind|invite|tell|message|write to) (?:the |our |all )?(§[\p{L}.]+|clients?|contractors?|consultants?|vendors?|bidders?|owners?|engineers?|architects?|teams?)|^(§[\p{L}.]+|the \w+) (?:has|have|got|received)\b`, 'iu')
/** Whom a line sends to, in the words it uses. */
export function receiversIn(line: string): string[] {
  const marked = withNames(line)
  const first = FIRST.exec(marked)
  return [...new Set([...(first ? [first[1] ?? first[2]!] : []), ...[...marked.matchAll(NAMED)].map((m) => m[1] ?? m[2]!)].map((n) => n.toLowerCase().replace(/§/g, '').replace(/^the /, '').replace(/[.,]+$/, '').replace(/s$/, '')))]
}

const TITLE = /^(?:mr|mrs|ms|dr|ar|er|prof|shri|smt)\.? +/i
const literal = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/**
 * The coworker knows the name of the person the job is for, and writes "Tell Asha" where it means them. Somebody else with
 * the same first name stays who they are: one with another surname, or any that the person named themselves (`said`).
 */
export function toThePerson(line: string, name: string, said: readonly string[]): string {
  const full = name.replace(TITLE, '').trim(), first = full.split(/\s+/)[0] ?? ''
  if (first.length < 2) return line
  const word = (w: string, more = ''): RegExp => new RegExp(W`(?<![\p{L}\p{M}])${literal(w)}(?![\p{L}\p{M}])${more}`, 'gu')
  const lower = word(first.toLowerCase())
  if (said.some((t) => t.toLowerCase().search(lower) >= 0)) return line
  const plain = line.normalize('NFC').replace(word(full), 'the person')
  return plain.replace(word(first, W`(?! \p{Lu})`), 'the person')
}

export interface Line { what: string; needs?: Needs }
/**
 * How many steps of this kind the lines need besides one more. Two letters to the same person can go in one mail, so
 * sends are counted by the people they name; a line that names nobody may be the same send again.
 */
export function neededFor(line: Line, others: readonly Line[], kind: Kind): number {
  const same = others.filter((o) => kindOf(o.what, o.needs)?.none === kind.none)
  if (kind !== KINDS.send) return kind === KINDS.book ? same.length + 1 : 1
  return Math.max(1, new Set([...same, line].flatMap((l) => receiversIn(l.what))).size)
}
