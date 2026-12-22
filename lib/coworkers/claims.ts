/**
 * "I have sent it" is checked against what really ran. Plain patterns, English and Hindi, sentence by sentence. Only
 * what the coworker says about its own doing counts: "the client sent" or "was sent on 3 May by them" is not a claim.
 */
import type { Risk } from './tools'

export interface Ran { gateName: string; risk: Risk; state: string }
interface Family { says: string; tests: readonly RegExp[]; holds: (r: Ran) => boolean }

const THING = String.raw`(?:e-?mails?|mails?|messages?|letters?|repl(?:y|ies)|posts?|invit(?:e|es|ation|ations)|proposals?|forms?|requests?|reminders?|files?|documents?|reports?)`
const PAPER = String.raw`(?:files?|documents?|sheets?|spreadsheets?|workbooks?|excel|word|pdf|presentations?|slides?|decks?|letters?|reports?)`
const ENTRY = String.raw`(?:tasks?|tickets?|projects?|calendar|events?|meetings?|reminders?|folders?|files?|names?|records?|contacts?|status|due dates?)`
const mine = (verbs: string, thing = ''): RegExp => new RegExp(String.raw`\bI(?:'ve|’ve| have)?(?: now| already| just| also| successfully){0,2} (?:${verbs})\b${thing ? String.raw`[^.!?\n]{0,60}\b${thing}\b` : ''}`, 'i')
const passive = (verbs: string, thing: string): RegExp => new RegExp(String.raw`^(?:done[.:,!]? )?(?:the |your |all |both |that )?(?:[\w-]+ ){0,4}${thing}(?: [\w@.-]+){0,6} (?:has|have) (?:now |already |just |successfully )?been (?:successfully )?(?:${verbs})\b`, 'i')
const bare = (verbs: string, thing: string): RegExp => new RegExp(String.raw`^(?:done[.:,!]? )?(?:(?:${verbs}) (?:the|your|to|it|them)\b|(?:the |your )?${thing} (?:${verbs})(?: to\b|[.!]?$))`, 'i')

const SENT = 'sent|emailed|mailed|posted|published|submitted|shared'
const FAMILIES: readonly Family[] = [
  { says: 'something was sent', tests: [mine(SENT), passive(SENT, THING), bare(SENT, THING), /(?:भेज|पोस्ट कर|जमा कर)\s*(?:दिया|दी|दिए|दिये|चुका|चुकी)/u, /\b(?:bhej|post kar|submit kar)\s*(?:diya|di|diye|chuka|chuki)\b/i], holds: (r) => r.risk === 'S' },
  { says: 'something was deleted', tests: [mine('deleted|removed|binned', ENTRY), passive('deleted|removed', ENTRY), /(?:हटा|मिटा|डिलीट कर)\s*(?:दिया|दी|दिए|दिये)/u, /\b(?:hata|mita|delete kar)\s*(?:diya|di|diye)\b/i], holds: (r) => r.risk === 'X' || r.risk === 'C' },
  { says: 'a file was made', tests: [mine('made|created|prepared|generated|saved|built|drafted|written', PAPER), passive('made|created|prepared|generated|saved', PAPER), /(?:फ़?ाइल|दस्तावेज़?|शीट|रिपोर्ट)[^।\n]{0,40}(?:बना|तैयार कर)\s*(?:दिया|दी|दिए)/u, /\b(?:file|sheet|report|document)\b[^.\n]{0,40}\b(?:bana|taiyar kar|tayyar kar)\s*(?:diya|di|diye)\b/i], holds: (r) => ['D', 'C', 'S'].includes(r.risk) },
  { says: 'something was changed or booked', tests: [mine('updated|changed|moved|renamed|booked|scheduled|rescheduled|assigned|closed|added|set up', ENTRY), passive('updated|changed|moved|renamed|booked|scheduled|assigned|closed|added', ENTRY)], holds: (r) => ['D', 'C', 'S', 'X'].includes(r.risk) },
]
const NOT_A_CLAIM = /\b(?:not|never|cannot|unable|without|draft(?:ed)? but|waiting|pending|once|if|when|will|would|should|could|can|to be|did(?:n't| not)|was(?:n't)|has(?:n't)|have(?:n't)|nothing|none|no)\b|n['’]t\b|नहीं|नही\b|\bnah?in?\b/i

/** What the answer says was done although no step of that kind ran to its end. */
export function falseClaims(answer: string, ran: readonly Ran[]): string[] {
  const done = ran.filter((r) => r.state === 'done' && !/^(?:plan|memory|person|results|job)\./.test(r.gateName))
  const sentences = answer.split(/(?<=[.!?।])\s+|\n+/).map((s) => s.replace(/^[\s\-*•\d.)#>]+/, '').replace(/[*_`]/g, '').trim()).filter((s) => s !== '' && s.length < 600)
  const found: string[] = []
  for (const f of FAMILIES) {
    if (done.some(f.holds)) continue
    const said = sentences.find((s) => !NOT_A_CLAIM.test(s) && f.tests.some((t) => t.test(s)))
    if (said) found.push(`"${said.slice(0, 160)}" (the record does not show that ${f.says})`)
  }
  return found
}
