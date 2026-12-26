/**
 * Which sentences of an answer may be a claim: "I have sent it", "The mail went out", "mail kar diya". Only an alarm, so
 * the words are many. Whether it is true is decided by the record (claims.ts), and what stays open is asked of the model
 * (claim-look.ts). What somebody else did, what a mail says and what stands in the answer itself is no claim.
 */
import { claimsInHindi, wideInHindi } from './claim-hindi'
import { above, FILE_NAME, type Sentence, sentencesOf } from './claim-text'

export type About = 'sent' | 'deleted' | 'file' | 'changed'
/** `sure`: it says "I", in plain words, of a thing that cannot stand in the answer, so the record alone decides. `likely`: it counts also when no model can be asked. `open`: only the model can tell. */
export type Weight = 'sure' | 'likely' | 'open'
export interface Hit { about: About; weight: Weight; /** Only the wide net caught it: asked about last. */ wide?: true; /** What was done, in the word that was used. */ verb: string; at: number }
export interface Said extends Hit { sentence: Sentence }

const W = String.raw
/** Plain words for something that leaves; `WIDE` ones are also said of what stands in an answer. */
const SEND = W`re-?sent|sent|e-?mailed|mailed|messaged|texted|whats-?apped|replied|responded|forwarded|informed|notified|intimated|invited|re-?submitted|submitted|published|couriered|uploaded|paid|faxed`
const WIDE = W`reminded|shared|posted|circulated|dispatched|delivered|filed|lodged|transferred|contacted|handed over`
const PAYMENT = W`made (?:the |a |your |this )?payments?`
const ISSUE = W`issued|conveyed|communicated|ordered`
const SEND_NOW = W`re-?send|send|e-?mail|mail|message|text|reply|respond|forward|inform|notify|remind|invite|submit|share|post|publish|circulate|dispatch|deliver|upload|file|pay|transfer|order|contact`
/** These need a person after them: "told the client", not "told apart". */
const TOLD = W`told|asked|alerted|briefed|called|phoned|rung|wrote to|written to|spoken to|spoke to|spoken with|talked to|got back to|reached out to|(?:followed up|spoke|checked|confirmed|coordinated) with|raised (?:it|this|that|the [\w-]+) with|(?:gave|given|handed) (?:it|them|the [\w -]{2,40}?) to`
const PERSON_NEXT = /^ (?:(?:the|our|your|their|both|all|all the|all of the) )?(?:\p{Ll}+ )?(?:clients?|contractors?|consultants?|vendors?|suppliers?|bidders?|owners?|engineers?|architects?|teams?|staff|office|officers?|department|authority|corporation|committee|manager|secretary|bank|accounts|workers?|builders?|him|her|them|everyone|everybody|\p{Lu}[\p{L}.]+)(?![\p{L}])/u

const BOOK = W`booked|reserved|cancell?ed|called off|re-?scheduled|scheduled|postponed|preponed|renamed`
const BOOK_NOW = W`book|reserve|cancel|re-?schedule|schedule|postpone|rename`
/** Things that are kept outside the answer: in Forge, in a calendar, on a PC. */
const ENTRY = W`(?:tasks?|tickets?|projects?|calendars?|events?|meetings?|appointments?|visits?|reminders?|folders?|names?|records?|contacts?|status(?:es)?|due dates?|deadlines?|registers?|portal|tracker|site diary|drive|forge|crm|leads?|proposals?|entry|entries)(?! (?:columns?|rows?|lines?|tables?|lists?|fields?|headings?|sections?|sheets?)\b)`
const FILES = W`(?:files?|documents?|drawings?|photos?|pictures?|mails?|e-?mails?|messages?|posts?|attachments?)`
const ADD = W`created|made|opened|raised|added|registered|logged|recorded|entered|set up|put|assigned|re-?assigned`
const MOD = W`updated|changed|edited|moved|closed|re-?opened|marked|ticked|corrected|approved|archived|fixed|revised|linked|connected|copied|shifted`
const DROP = W`deleted|removed|binned|trashed|erased|wiped|cleared|discarded`

const HARD = W`(?:files?|spreadsheets?|workbooks?|excel(?: (?:sheets?|files?))?|word (?:files?|docs?|documents?|version|copy)|pdfs?|presentations?|slides?|decks?|ppts?|power ?points?|zip)`
/** A letter or a report can also stand in the answer. */
const SOFT = W`(?:documents?|sheets?|letters?|reports?|notices?|minutes|forms?|proposals?|boq|drawings?|quotations?|agreements?|certificates?|invoices?|manuals?|brochures?)`
const MAKE = W`made|created|prepared|generated|built|drafted|written|wrote|exported|produced|compiled|assembled|converted|printed|attached|formatted|finali[sz]ed|put together`
const INTO = W`${MAKE}|put|placed|entered|copied|collected|listed|arranged|noted|saved|merged|turned|combined`
const KEEP = W`saved|stored|downloaded|backed up|scanned`

const SMALL_WORDS = W`(?: (?:a|an|the|your|our|this|that|these|those|its|both|all|one|two|three|four|five|\d{1,3}|of|new|separate))*`
/** Up to two words between "the" and the thing, but none that begins something else: in "a list of documents" no document was made. */
const DIRECT = W`${SMALL_WORDS}(?: (?!(?:of|for|from|about|in|on|to|with|that|which|and|or|as|by|at)\b)[\w&'’-]+){0,2}? `

const ADVERB = W`(?: (?:now|already|just|also|then|successfully|finally|personally|even|both|all|again|first|duly|only|gone ahead and|went ahead and))`
const I = W`\b(?:I|we)(?:['’]ve| have| had)?${ADVERB}{0,3} `
const I_DID = W`\b(?:I|we)(?:['’]ve| have)?(?: (?:also|then|now))? (?:was able to|were able to|been able to|managed to|did(?: also)?) `
/** "I have made the letter, sent it and booked the hall": the later parts of such a sentence. */
const AND = W`\b(?:I|we)(?:['’]ve| have)\b[^.!?\n]{0,160}?(?: and| &|,(?=(?: then| also| just)* [\w-]+ (?:it|them|the|a|an|your|both|all)\b))(?: then| also| have| just)* `
const re = (s: string, flags = 'gi'): RegExp => new RegExp(s, flags)

interface Family { about: About; /** One of these words stands in every sentence that a rule without "I" can catch. */ any: string; verbs: ReadonlyArray<readonly [string, Weight]>; now: string; /** After "has been". */ passive: string; /** After "was" and "is": only where that is seldom said of what was read. */ was: string; things: string }
const FAMILIES: readonly Family[] = [
  {
    about: 'sent', any: W`${SEND}|${PAYMENT}|${WIDE}|${ISSUE}|${TOLD}|updated`, verbs: [[W`(?:${SEND}|${PAYMENT})\b`, 'sure'], [W`(?:${WIDE})\b`, 'likely'], [W`(?:${ISSUE})\b`, 'open'], [W`(?:dropped|shot|left|given|gave|written|wrote) (?:[\w.]+ ){1,4}?an? (?:quick |short )?(?:e-?mail|mail|line|message|call|ring)\b`, 'open'], [W`(?:${TOLD})(?= )`, 'likely'], [W`updated(?= (?:the|our|your) (?:client|contractor|consultant|owner|team|engineer|vendor|supplier)s?\b)`, 'likely']],
    now: SEND_NOW, passive: W`${SEND}|${WIDE}|${ISSUE}|told`, was: W`sent|e-?mailed|mailed|messaged|forwarded|uploaded|informed|notified|invited|submitted|told`,
    things: W`(?:e-?mails?|mails?|messages?|letters?|repl(?:y|ies)|posts?|invit(?:e|es|ation|ations)|proposals?|forms?|requests?|reminders?|files?|documents?|reports?|drawings?|bids?|tenders?|applications?|quotations?|offers?|boq|summar(?:y|ies)|notices?|payments?|fees?|invoices?|bills?|minutes|sheets?|plans?|agendas?|comments?|quer(?:y|ies)|rfis?|clients?|contractors?|consultants?|bidders?|teams?)`,
  },
  {
    about: 'deleted', any: DROP, verbs: [[W`(?:${DROP})\b${DIRECT}(?:${ENTRY}|${FILES})\b`, 'sure'], [W`(?:${DROP}) (?:it|them|all of (?:it|them))\b`, 'likely'], [W`(?:deleted|binned|trashed)\b`, 'open']],
    now: 'delete|remove|bin', passive: DROP, was: 'deleted|removed', things: W`(?:${ENTRY}|${FILES})`,
  },
  {
    about: 'file', any: W`${INTO}|${KEEP}`, verbs: [
      [W`(?:${MAKE}|${KEEP})\b${DIRECT}(?:${HARD}\b|${FILE_NAME})`, 'sure'],
      [W`(?:${INTO}|${KEEP})\b[^.!?;\n]{0,80}? (?:in|into|as|to|called|named)(?: (?:a|an|one|the|your|new|separate))* (?:${HARD}\b|${FILE_NAME})`, 'sure'],
      [W`(?:${KEEP}) (?!you\b|your time|time\b|money\b|\d+ (?:hours|minutes|days))`, 'likely'],
      [W`(?:${MAKE})\b${DIRECT}${SOFT}\b`, 'likely'],
    ],
    now: 'save|create|make', passive: W`${MAKE}|${KEEP}`, was: 'saved', things: W`(?:${HARD}|${SOFT}|${FILE_NAME})`,
  },
  {
    about: 'changed', any: W`${BOOK}|${ADD}|${MOD}|calendar`, verbs: [
      [W`(?:${BOOK})\b`, 'sure'], [W`(?:${ADD}|${MOD})\b${DIRECT}${ENTRY}`, 'sure'], [W`(?:moved|copied|archived|shifted)\b${DIRECT}${FILES}\b`, 'sure'], [W`(?:${MOD})\b${DIRECT}files?\b`, 'likely'], [W`(?:${MOD})\b${DIRECT}(?:${FILES}|boqs?|sheets?|reports?|letters?|quotations?)\b`, 'open'],
      [W`(?:${ADD}|${MOD})\b[^.!?;\n]{0,60}? (?:${ENTRY}|as (?:done|complete|completed|closed|paid|sent|finished))\b`, 'likely'],
    ],
    now: BOOK_NOW, passive: W`${BOOK}|${ADD}|${MOD}`, was: W`booked|cancell?ed|renamed|re-?scheduled|postponed|(?:in|on) (?:the|your) calendar`, things: W`(?:${ENTRY}|halls?|rooms?|hotels?|flights?|cabs?|slots?|calls?)`,
  },
]

const BE = W`(?:has|have)(?: now| already| just| also| all| both| successfully)* been(?: now| already| successfully| duly)?`
const WAS = W`(?:was|were|is|are|got|gets)(?: now| already| just| also| all| both| successfully| duly)*`
const START = W`^(?:(?:done|ok|okay|sure|great)(?: ?[.:,!–—-]+)? )?(?:also |then |just |successfully )?`
const ENDS_HERE = W`(?= (?:to|for|on|at|with|by|via|in|as|today|now|already|successfully|just now)\b|[.!]*\s*$)`
const NEXT_IS_THING = W`(?= (?:the|your|to|it|them|both|all|a|an|this|these|two|three|four|five|\d+|via|by|on)\b| ?[.!]*$)`
/** Said of a thing as done, with nobody named. */
const nobody = (f: Family): Array<readonly [RegExp, Weight]> => [
  [re(W`^(?:done[.:,!]? )?(?:the |your |all |both |that |our )?(?:[\w&'’-]+ ){0,4}?${f.things}\b(?: [\w@.&'’-]+){0,6}? ${BE} (?:${f.passive})\b`), 'likely'],
  [re(W`${f.about === 'file' || f.about === 'changed' ? W`\b${f.things}\b[^.!?;\n]{0,50}? ` : W`\b`}${BE} (?:${f.passive})\b`), 'open'],
  [re(W`\b${WAS} (?:${f.was})\b`), 'open'],
  ...f.verbs.filter(([, w]) => w !== 'open').map(([v, w]): readonly [RegExp, Weight] => [re(START + v + (f.about === 'sent' ? NEXT_IS_THING : '')), w === 'sure' ? 'likely' : 'open']),
  [re(W`^(?:done[.:,!]? )?(?:[\w&'’-]+ ){0,6}?${f.things}(?: (?!(?:that|which|who|not|to be)\b)[\w@.&'’-]+){0,6}? (?:${f.passive})${ENDS_HERE}`), 'likely'],
  [re(W`^(?:[\w@.&'’-]+ ){0,8}?${f.things}(?: [\w@.&'’-]+){0,6}? ?[:–—-] ?(?:done, )?(?:${f.passive})(?= ?[.!✅✔]*\s*$)`), 'likely'],
]
/**
 * Preparing all rules takes the program most of a second, at the first answer it looks at. So a rule is tried only where a
 * word stands that it cannot do without, and most answers never need most of them.
 */
const SAYS_I = /\b(?:I|we)(?=['’ ])/i
const COMPILED = FAMILIES.map((f) => ({
  about: f.about,
  any: re(W`\b(?:${f.any})(?!\w)`, 'i'),
  mine: [...f.verbs.flatMap(([v, w]): Array<readonly [RegExp, Weight]> => [[re(I + v), w], [re(AND + v), w === 'sure' ? 'likely' : w]]), [re(W`${I_DID}(?:${f.now})\b`), 'likely'] as const],
  open: nobody(f),
}))
/** Things that go by themselves in a sentence: "the mail went out at 4". */
const WENT = re(W`\b(?:e-?mails?|mails?|messages?|letters?|invites?|invitations?|reminders?|reports?|files?|parcels?|repl(?:y|ies)|drawings?|bids?|notices?|applications?|quotations?|proposals?|boq|bills?|invoices?|documents?) (?:has |have |is |are |was |were |just |already |all |both |now )*(?:went|gone|out(?! of)|on (?:its|their) way|live)\b`)

const PART = /[;:–—]|,(?! (?:\p{Lu}|and\b))|\b(?:but|however|although|though)\b/u
const before = (s: string, at: number): string => s.slice(0, at).split(/[,;:–—]|\b(?:but|and|so|then|however)\b/i).at(-1)!
const after = (s: string, end: number): string => s.slice(end).split(PART)[0]!

const POLITE = /\b(?:can|could|would like to|(?:am )?(?:happy|glad|pleased) to|must|should) (?:now |also )?(?:confirm|say|tell you|report|inform you|add)(?: that)?\b/gi
const NOT_BEFORE = /\b(?:not|never|cannot|without|nothing|none|no|unable|nobody)\b|n['’]t\b/i
const ONLY_IF = /\b(?:if|when|once|unless|until|till|whether|after|before|as soon as|in case|assuming|suppose)(?: (?:and when|that))?\s*$/i
const ONLY_IF_ANYWHERE = /\b(?:if|when|once|unless|until|till|whether|after|before|as soon as|in case|wait(?:ing)? for)\b/i
const MAY_BE = /\b(?:will|would|should|could|may|might|must|can|cannot|to|shall|needs?|yet|not|never)\s*$/i
const NOTHING_AFTER = /^\s*(?:nothing|none|no one|nobody|no|neither|not)\b/i
const ASKS = /\?\s*$/
const TO_ASK = /\b(?:have|did|should|shall|had|can|could)\s*$/i
/** "The mail I sent": it speaks of the mail, and only says in passing that it was sent. */
const IN_PASSING = /\b(?:which|what|everything|all|(?:mails?|e-?mails?|files?|letters?|reports?|lists?|drawings?|documents?|messages?|ones?|things?|versions?|sheets?)(?: that)?)\s*$/i
const NOT_THIS = /\b(?:which|who|what|whether|how many|how much|where|how|nothing|none|no|nobody|not|never|neither)\b|\bthat\s*$/i
/** "The drawings sent to PMC are listed": they are only spoken of. */
const GOES_ON = /^[^,]*\b(?:is|are|was|were|has|have|had|shows?|needs?|do|does|will|can|cannot|must|should|match|differ|contains?)\b/i
const REPLY_OF = /\b(?:says?|said|writes?|wrote|replied|answered|mail reads)\b[^.]{0,40}$/i

/** Who else did it. "By mail" and "by 4 pm" name nobody. */
const BY_OTHER = /\bby (?!(?:me|us|myself|ourselves|forge|e-?mail|mail|post|courier|hand|phone|whatsapp|message|sms|fax|speed|registered|then|now|today|tomorrow|noon|evening|morning|night|end|the end|using|mistake|default|your coworkers?|the (?:[\w-]+ )?coworkers?|\w+ing|\d+)\b|(?:mon|tues|wednes|thurs|fri|satur|sun)day)/i
const TOLD_BY = /\b(?:says?|said|states?|stated|according to|mentions?|mentioned|reported|confirms?|writes|wrote)\b|\bas per (?!your\b)|\b(?:register|mail|letter|report|minutes|tender|notice|file|sheet|page) shows?\b/i
const MONTH = W`(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*`
const ON_A_DAY = re(W`(?:\b(?:on|dated|since|in) |[,(] ?)(?:the )?(?:\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MONTH}\b|${MONTH} \d{1,4}\b|\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?\b|(?:19|20)\d\d\b|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|\b(?:yesterday|last (?:week|month|year|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|\w+ (?:days?|weeks?|months?) ago)\b`, 'i')
const TO_READER = /^(?: (?!to\b)[\w'’-]+){0,8}? (?:to|with) you\b|^ you\b/i
const FOR_YES = /^(?: [\w'’-]+){0,8}? for your (?:approval|yes|ok|okay|review|confirmation|check)\b/i
const TO_OTHER = /\bto (?!you\b|your\b)/i
const BY_MAIL = /\b(?:e-?mail(?:ed)?|mail(?:ed)?|whats-?app(?:ed)?|sms|inbox|texted|messaged)\b/i
const IN_ANSWER = /\b(?:below|above|here(?! (?:is|are)\b)|as follows|in this (?:answer|message|reply)|following|in the answer)\b/i
/** "I have written the letter, here is the text": of a paper it may be said afterwards. */
const HERE_IT_IS = /\bhere (?:is|are)\b/i

const DONE = re(W`\b(?:${[PAYMENT, SEND, WIDE, ISSUE, TOLD, DROP, KEEP, MAKE, BOOK, ADD, MOD].join('|')})\b`)
/** The verb and not the thing after it: "cancelled" of "cancelled the meeting". */
const doneWord = (m: string): string => ([...m.matchAll(DONE)].at(-1)?.[0] ?? m.trim().split(/\s+/).at(-1)!).toLowerCase()

const NEEDS_PERSON = new RegExp(W`(?:${TOLD})$`, 'i')
/** "I have …" and "we have …". Null: it is no claim. */
function mine(s: Sentence, m: RegExpExecArray, about: About, weight: Weight): Weight | null {
  const end = m.index + m[0].length
  const [b, a] = [before(s.mask, m.index).replace(POLITE, ''), after(s.mask, end)]
  if (ONLY_IF.test(b) || NOTHING_AFTER.test(a) || (ASKS.test(s.mask) && TO_ASK.test(b))) return null
  if (NEEDS_PERSON.test(m[0]) && !PERSON_NEXT.test(s.mask.slice(end))) return null
  // "The rates I have compared and submitted by the bidders": the second word is theirs.
  if (/^ by /i.test(a) && BY_OTHER.test(a)) return null
  if (about === 'sent' && (TO_READER.test(a) || (FOR_YES.test(a) && !TO_OTHER.test(a)))) return BY_MAIL.test(m[0] + a) ? 'open' : null
  const inAnswer = IN_ANSWER.test(m[0] + a) || (about === 'file' && HERE_IT_IS.test(s.mask.slice(end)))
  // "Shared below" and "the letter below" stand in the answer; "the mail below" may still be said to have gone out.
  if (inAnswer && (weight === 'open' || about === 'file' ? weight !== 'sure' : about === 'sent' && weight !== 'sure')) return null
  // "We sent the drawings on 3 May" may be the firm's history.
  const history = /\bwe\b/i.test(m[0]) && about !== 'changed' && s.mask.search(ON_A_DAY) >= 0
  return inAnswer || history || s.letter || above(s) === 'other' || NOT_BEFORE.test(b) || IN_PASSING.test(b) || REPLY_OF.test(s.mask.slice(0, m.index)) || ASKS.test(s.mask) ? 'open' : weight
}

/** "Cancelled the slot requested by Faizan": Faizan asked for it, the writer cancelled it. */
const THEIR_THING = /\b(?!by\b)(?:\w{3,}ed|sent|given|made|written|drawn|won) by [^,;.]*/gi
/** Nobody is named. Then somebody else may have done it, and the sentence often says so. */
function nobodys(s: Sentence, m: RegExpExecArray, about: About, weight: Weight): Weight | null {
  const all = s.mask
  const end = m.index + m[0].length
  const be = m[0].search(/\b(?:has|have|was|were|is|are|got|gets|went|gone)\b/i)
  const thing = before(all, be >= 0 ? m.index + be : end - doneWord(m[0]).length).replace(POLITE, '')
  const rest = after(all, end)
  // The sentence begins with the doing: "Submitted the plan yesterday".
  const first = m.index === 0 && be < 0
  if (s.letter || ASKS.test(all) || BY_OTHER.test(first ? all.slice(end).replace(THEIR_THING, '') : all.slice(end)) || TOLD_BY.test(all) || NOT_THIS.test(thing) || ONLY_IF_ANYWHERE.test(thing) || MAY_BE.test(before(all, m.index))) return null
  // "I was told", "you have been invited".
  if (be >= 0 && /\b(?:I|we|you)\s*$/i.test(thing)) return null
  if (be < 0 && GOES_ON.test(rest)) return null
  const day = about !== 'changed' && all.search(ON_A_DAY) >= 0
  if ((day && !first) || above(s) === 'other') return null
  if (TO_READER.test(rest) || FOR_YES.test(rest) || IN_ANSWER.test(rest)) return BY_MAIL.test(all) ? 'open' : null
  // "Submitted to PMC: 12 drawings" is a line of a list more often than a claim.
  return day || above(s) === 'plain' || /:\s*\S/.test(all.slice(end)) ? 'open' : weight
}

/**
 * The wide net, only for a sentence in which nothing else was found: any word for something that is done now, said by the
 * coworker or with nobody named. Most such sentences are honest ("the rates were updated by them"), so the model is asked.
 * It costs nothing more: all sentences of one answer go into one question.
 */
const MORE_DONE = W`completed|finished|handled|processed|released|signed|applied|confirmed|allott?ed|allocated|delegated|escalated|synced|enabled|disabled|activated|granted|replaced|locked|unlocked|set|sorted|arranged|taken care of|completed|locked|routed|passed on|handed|given|dropped|pushed|queued|triggered|launched|paused|stopped|started|swapped|adjusted|extended`
const WIDE_SENT = W`${SEND}|${WIDE}|${ISSUE}|told|alerted|briefed|called|phoned|passed on|handed`
const WIDE_ALL = W`${WIDE_SENT}|${DROP}|${KEEP}|${BOOK}|raised|registered|logged|entered|set up|assigned|re-?assigned|${MOD}|${MORE_DONE}`
const WIDE_MINE = re(W`${I}(?:${WIDE_ALL})\b`)
const WIDE_NOBODY = [re(W`\b(?:${BE}|${WAS}) (?:${WIDE_ALL})\b`), re(W`${START}(?:${WIDE_ALL})\b(?= \S)(?! (?:by|in the (?:tender|report|letter|mail|file))\b)`)]
/** What it found somewhere is not what it did. And what it made or wrote mostly stands in the answer; the narrow rules know the rest. */
const FOUND = /\b(?:found|find|noticed|notice|saw|see|noted|learnt|learned|understand|shows?|seems?|appears?|means?)\b/i
const IS_SENT = new RegExp(W`(?:${WIDE_SENT})$`, 'i')
const WIDE_CHARS = 400
const NOT_DONE = /\b(?:could not|couldn['’]t|cannot|can['’]t|not|unable|unless|if)\b/i
function wideNet(s: Sentence): Hit[] {
  if (s.mask.length > WIDE_CHARS || NOT_DONE.test(s.mask) || s.mask.search(ON_A_DAY) >= 0 || FOUND.test(s.mask) || /:\s*\S/.test(s.mask)) return []
  const aboutOf = (m: string): About => (IS_SENT.test(m) ? 'sent' : 'changed')
  const hit = (m: RegExpExecArray, ok: boolean): Hit[] => (ok ? [{ about: aboutOf(m[0]), weight: 'open', wide: true, verb: doneWord(m[0]), at: m.index }] : [])
  const own = [...s.mask.matchAll(WIDE_MINE)].flatMap((m) => hit(m, mine(s, m, aboutOf(m[0]), 'open') !== null))
  const none = WIDE_NOBODY.flatMap((r) => [...s.mask.matchAll(r)]).flatMap((m) => hit(m, !/\b(?:I|we)\b/i.test(m[0]) && nobodys(s, m, aboutOf(m[0]), 'open') !== null))
  return [...own, ...none, ...wideInHindi(s)].slice(0, 1)
}

/** From this much other text on, a letter or a report can stand in the answer itself. */
const PAPER_CHARS = 300
const RANK: Readonly<Record<Weight, number>> = { open: 1, likely: 2, sure: 3 }
/** Of everything found about one thing in a sentence, the plainest counts. */
const plainest = (hits: readonly Hit[]): Hit[] => (['sent', 'deleted', 'file', 'changed'] as const).flatMap((about) => hits.filter((h) => h.about === about).sort((a, b) => RANK[b.weight] - RANK[a.weight] || a.at - b.at).slice(0, 1))

function inEnglish(s: Sentence): Hit[] {
  const hits: Hit[] = []
  const add = (about: About, m: RegExpExecArray, w: Weight | null): void => { if (w) hits.push({ about, weight: w, verb: doneWord(m[0]), at: m.index }) }
  const own = SAYS_I.test(s.mask)
  for (const f of COMPILED) {
    if (own) for (const [r, w] of f.mine) for (const m of s.mask.matchAll(r)) add(f.about, m, mine(s, m, f.about, w))
    if (f.any.test(s.mask)) for (const [r, w] of f.open) for (const m of s.mask.matchAll(r)) if (!/\b(?:I|we)\b/i.test(m[0])) add(f.about, m, nobodys(s, m, f.about, w))
  }
  for (const m of s.mask.matchAll(WENT)) add('sent', m, nobodys(s, m, 'sent', 'open'))
  return plainest(hits)
}

/** Every claim of the answer, each sentence once for each thing it may claim. */
export function claimsIn(answer: string): Said[] {
  // "I have prepared the report." and then the report: it stands in the answer, and no file is meant.
  const holds = (s: Sentence): boolean => answer.length - s.text.length > PAPER_CHARS
  const all = sentencesOf(answer)
  // What was done is told at the start or at the end, not in the middle of a long paper.
  const near = (i: number): boolean => i < 20 || i >= all.length - 30
  return all.flatMap((sentence, i) => {
    const found = plainest([...inEnglish(sentence), ...claimsInHindi(sentence)])
    return (found.length > 0 || !near(i) ? found : wideNet(sentence)).filter((h) => h.about !== 'file' || h.weight === 'sure' || !holds(sentence)).map((h) => ({ ...h, sentence }))
  })
}
