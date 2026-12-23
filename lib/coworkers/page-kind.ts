/**
 * What kind of page this really is (OC30). Many sites answer "session expired" or a robot check as if all were well, and
 * then "no tenders found" would be a lie. Decided by code from the page's own words, never by a model. Pure: no imports,
 * used by the plain page reader and by both browsers.
 */
export type PageKind =
  /** An ordinary page. */
  | 'page'
  /** A list that is truly empty. The only kind after which "nothing found" may be said. */
  | 'no-records'
  | 'session-expired' | 'sign-in' | 'robot-check'
  /** The site says itself that it is out of order, or that there is no such page. */
  | 'not-working'
  /** Almost no words: it did not load, or needs a real browser. */
  | 'blank'

export interface PageFacts {
  text: string
  title?: string
  /** A password box is in sight. */
  passwordField?: boolean
  /** A robot check stands on the page (its frame or box was seen). */
  robotBox?: boolean
  /** Rows with content in the page's lists and tables, when known. */
  rows?: number
}

const EXPIRED = /\b(?:session|login|log-?in|sign-?in)\b[^.\n]{0,40}\b(?:has |is |was |have |been |got )*(?:expired|timed[\s-]?out|time[\s-]?out|ended|invalid|terminated)\b|\b(?:invalid|expired|stale) session\b|\byou (?:have been|were|are) (?:automatically )?(?:logged|signed) out\b|\b(?:log|sign)[\s-]?in again\b|(?:सत्र|सेशन)[^।\n]{0,30}(?:समाप्त|ख़?त्म|ख़त्म|अमान्य)|(?:फिर से|दोबारा|पुनः)\s?(?:लॉग\s?इन|लॉगिन|साइन\s?इन)/iu
/** "Your session will expire in 10 minutes" is a warning on a page that works. */
const NOT_YET = /\b(?:will|may|might|can|could|would|if|when|after|before|until|avoid|prevent)\b|जाएगा|होने वाला|यदि|अगर/iu
const ROBOT = /\b(?:verify|confirm|prove|check(?:ing)?)\b[^.\n]{0,30}\b(?:you are|you're|that you are|if you are|you) (?:a )?(?:human|not a (?:robot|bot))\b|\bi(?:'|’)?\s?a?m not a robot\b|\bchecking your browser\b|\bunusual traffic\b|\bhuman verification\b|\bare you a (?:robot|human)\b|\benable javascript and cookies to continue\b|\b(?:enter|type|solve)[^.\n]{0,30}captcha\b|मैं रोबोट नहीं|(?:कैप्चा)[^।\n]{0,20}(?:दर्ज|भरें|डालें)/iu
const ROBOT_TITLE = /^(?:just a moment|attention required|security check|are you a robot|robot check|access denied)\b/iu
const SIGN_IN = /^(?:(?:please |kindly )?(?:sign|log)[\s-]?in|(?:user|member|bidder|vendor|citizen|department)? ?login|(?:please |you (?:must|need to|have to) )?(?:sign|log)[\s-]?in (?:to|first|before)\b.{0,80}|(?:कृपया )?(?:लॉग\s?इन|लॉगिन|साइन\s?इन)(?: करें)?)[.!: ।]*$/iu
const NONE = /\bno (?:matching |active |open |new |such |more )?(?:records?|results?|data|entries|entry|tenders?|items?|rows?|matches|documents?|notices?|applications?|bids?|files?)\b(?: (?:were|was|are|is|have been|has been))?(?: ?(?:found|available|exist|to (?:display|show)|match(?:es|ing)?|yet|published|in this list|at (?:this|the) (?:time|moment)))|\b(?:nothing|none) (?:was |were )?found\b|\b0 (?:records?|results?|tenders?|items?|entries|matches)\b|\bshowing 0 (?:to|of|-)\b|\b(?:did|does) not match any\b|\blist is empty\b|कोई (?:भी )?(?:रिकॉर्ड|परिणाम|डेटा|निविदा|जानकारी|दस्तावेज़?)[^।\n]{0,20}(?:नहीं|उपलब्ध नहीं)|(?:रिकॉर्ड|परिणाम|निविदा) (?:नहीं|उपलब्ध नहीं)/iu
/** The same, said in other ways. */
const EMPTY = /\b(?:no|0|zero) (?:\w+ ){0,3}?(?:records?|results?|tenders?|data|items?|entries|notices?|notifications?|bids?|matches|documents?)\b(?: (?:(?:are|is|was|were|have been|has been) )?(?:found|available|published|listed|to (?:show|display)|at (?:present|this time|the moment)|exist))|nothing (?:was |is )?(?:found|to (?:show|display))|(?:there (?:are|is) (?:currently |at present )?no (?:\w+ ){0,3}?(?:records?|tenders?|notices?|bids?|results?))|कोई (?:\S+ ){0,3}?(?:रिकॉर्ड|निविदा|निविदाएं|परिणाम|सूचना|डेटा|डाटा)[^।\n]{0,30}नही/i
const NOT_WORKING = /(?:page|file|site) (?:was |is |could )?not (?:be )?found|\b(?:temporarily |currently )?unavailable\b|under maintenance|access denied|\bforbidden\b|internal server error|something went wrong|रखरखाव|(?:पेज|पृष्ठ|साइट|वेबसाइट|सेवा)[^।\n]{0,20}(?:उपलब्ध नहीं|नहीं मिल)/i

/** "404 Not Found" and "Error 503" are faults; "Cement: Rs 403 a bag" is a price. A number alone counts only on a page that says next to nothing. */
const CODE = String.raw`(?:40[134]|50[0234])`
const CODE_WORDS = '(?:error|not found|forbidden|unauthori[sz]ed|internal|bad (?:gateway|request)|service|gateway|access denied|sorry|oops)'
const FAULT_LINE = new RegExp(String.raw`^[^\p{L}\p{N}]*${CODE}[^\p{L}\p{N}]+${CODE_WORDS}|\b(?:error|http(?:/[\d.]+)?|status|code)[^\p{L}\p{N}]{0,3}${CODE}(?=[^\p{L}\p{N}]*(?:$|${CODE_WORDS}))`, 'iu')
const CODE_ALONE = new RegExp(String.raw`^[^\p{L}\p{N}]*${CODE}[^\p{L}\p{N}]*$`, 'u')
const NEXT_TO_NOTHING = 200
const outOfOrder = (first: readonly string[], size: number): boolean => has(first, NOT_WORKING) || has(first, FAULT_LINE) || (size < NEXT_TO_NOTHING && has(first, CODE_ALONE))

const LONG_LINE = 220
/** Longer pages are about something: a help text about sessions is not an expired one. */
const THIN = 1_500
const SMALL = 6_000

const has = (lines: readonly string[], words: RegExp, not?: RegExp): boolean => lines.some((l) => l.length <= LONG_LINE && words.test(l) && !(not?.test(l) ?? false))

export function pageKind(p: PageFacts): PageKind {
  // A long page is about something. Its words are not searched at all, so a huge one costs nothing.
  if (p.text.length > SMALL * 2 || p.text.trim().length > SMALL) return 'page'
  const text = p.text.normalize('NFC').trim()
  const title = (p.title ?? '').normalize('NFC').trim()
  const lines = [title, ...text.split('\n')].map((l) => l.replace(/^[#\-|\s]+/, '').replace(/\s+/g, ' ').trim()).filter(Boolean)
  const rows = p.rows ?? 0
  if (rows < 3) {
    if (text.length <= THIN && (ROBOT_TITLE.test(title) || has(lines, ROBOT) || (p.robotBox === true && text.length < 300))) return 'robot-check'
    if (has(lines, EXPIRED, NOT_YET)) return 'session-expired'
    if (p.passwordField === true) return 'sign-in'
    if (text.length <= THIN && has(lines, SIGN_IN)) return p.passwordField === false && text.length > 400 ? 'page' : 'sign-in'
  }
  // Asked before the empty list: a site that is out of order often shows an empty list as well.
  if (rows === 0 && text.length <= THIN && outOfOrder(lines.slice(0, 12), text.length)) return 'not-working'
  if (rows === 0 && (has(lines, NONE) || has(lines, EMPTY))) return 'no-records'
  return text.replace(/\s/g, '').length < 20 && !smallNotice(text) && title.length < 60 && rows === 0 ? 'blank' : 'page'
}
/** "Tender 14: school hall" is short and still says something. "Loading 40%" does not. */
const smallNotice = (text: string): boolean => /\p{N}/u.test(text) && text.split(/\s+/).length >= 3 && !/%|loading|wait|लोड/iu.test(text)

/** Was the page itself seen? If not, nothing may be said about what is on it. */
export const wasSeen = (kind: PageKind): boolean => kind === 'page' || kind === 'no-records'

/** One line for the coworker, or null for an ordinary page. */
export function kindNote(kind: PageKind): string | null {
  if (kind === 'session-expired') return 'The site says the session has ended. This is not an empty list. Open the start page again, or ask the person to sign in.'
  if (kind === 'sign-in') return 'The site wants a sign-in first. What is behind it was not read. Only the person may sign in.'
  if (kind === 'robot-check') return 'The site shows a robot check instead of the page. Nothing was read. Only the person may pass it.'
  if (kind === 'not-working') return 'The site says that it is not working, or that there is no such page. What should be here was not read. Do not say that nothing was found.'
  if (kind === 'blank') return 'The page has almost no words. Do not say that nothing was found: it may not have loaded.'
  return kind === 'no-records' ? 'The list is really empty for this search.' : null
}
