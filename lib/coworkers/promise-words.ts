/** Words by which code knows a promise, a deadline, a no and hearsay, in English, Hindi and Hindi in English letters. All are read in text that went through `plainText`. */
import { plainText, readTime } from './say-when'

const DEEDS = 'send|share|give|hand|submit|prepare|finish|complete|write|draw|make|upload|forward|mail|e-?mail|whatsapp|call|phone|ring|ask|tell|talk to|speak to|meet|visit|go to|check|review|read|sign|approve|pay|buy|order|book|arrange|bring|get|collect|deliver|confirm|update|revise|correct|fix|measure|print|file|reply|answer|look at|follow up'
// String.raw: Next's tool for making the code small loses a backslash of a plain template string (tests/unit/coworkers/built-text.test.ts).
export const ENGLISH = new RegExp(String.raw`\b(?:i'?ll|i will|i shall|i am going to|i'?m going to|i have to|i need to|i must)\s+(?:also\s+|then\s+|definitely\s+|try to\s+)?((?:${DEEDS})\b.*)$`, 'u')
/** "main kal drawing bhej dunga", "bhejunga"; the ending says that it is the speaker, and later. */
export const HINGLISH = /(?:^|\s)[a-z]*(?:bhej|likh|bana|kar|de|le|mil|la|bata|dekh|jaa?|dikha|pahuncha|bula|puch|pooch)[a-z]*(?:\s?d(?:u|oo)|\s?l(?:u|oo)|u|oo|aau|aaoo)n?g[ai](?=\s|$)/u
export const HINDI = /(?:ूंगा|ूंगी|ऊंगा|ऊंगी)(?![\p{L}\p{M}])/u
export const NOT = /\b(?:won't|will not|not|never|nahi+n?|mat)\b|नहीं|नही(?![\p{L}\p{M}])/u
/** "If they agree, I'll send it" is no promise yet, and what another person said is not theirs. */
export const MAYBE = /\b(?:if|unless|maybe|perhaps|might|agar|shayad)\b|अगर|शायद/u
export const OTHERS = /\b(?:he|she|they|\p{L}+) (?:said|says|told|wrote|writes)\b|["“”]|\bbola\b|\bboli\b|बोला|बोली|कहा/u

export const sentencesOf = (text: string): string[] => text.normalize('NFC').split(/(?<=[.!?।])\s+|\n+|\s*[;]\s*/u).map((x) => x.trim()).filter((x) => x !== '')

const BY = /\b(?:by|before|until|till|no later than|not later than|at the latest(?=\s*(?:$|[.,!]|(?:by|at|on)\b|\d))|latest by|deadline|last date|due|closes|closing|tak|se pehle|se pahle)\b|(?<![\p{L}\p{M}])(?:तक|से पहले|अंतिम तिथि|अंतिम तारीख)(?![\p{L}\p{M}])/u
const REMIND = /\bremind(?:er)?\b|\byaad (?:dila|kara)|याद (?:दिला|करा)/u
/** "Remind me at 5", "remind me tomorrow by 5": that is when the bell should ring, whatever follows. */
const RING_THEN = /\bremind me(?: (?!to\b|that\b|about\b|of\b)\S+){0,4}? (?:at|by) \d/u
/** Done at that very time, not until then. */
const AT_THAT_TIME = /\b(?:call|phone|ring|meet|visit|talk to|speak to|go to|mil|phone kar|call kar)|मिल|फोन/u

/** Must something be finished by the time these words name? Then a bell at that very time is too late. */
export function isDeadline(quote: string): boolean {
  if (!readTime(quote)) return false
  const t = plainText(quote)
  if (REMIND.test(t)) return BY.test(t) && !RING_THEN.test(t)
  return BY.test(t) || (isPromise(quote) && !AT_THAT_TIME.test(t))
}
export function isPromise(quote: string): boolean {
  const t = plainText(quote).replace(/[.!।]+$/u, '')
  return !REMIND.test(t) && (ENGLISH.test(t) || HINGLISH.test(t) || HINDI.test(t))
}
