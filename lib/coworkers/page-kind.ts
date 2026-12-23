/**
 * What did the site really show? Many answer "all well" with a page that only says the session is over or asks whether a
 * person is there. Read as a normal page, that becomes "no tenders found". Word lists, English and Hindi, no model.
 */
export const PAGE_KINDS = ['normal', 'empty list', 'session expired', 'sign in', 'robot check', 'not working'] as const
export type PageKind = (typeof PAGE_KINDS)[number]

const SESSION = /\b(?:session|login)\b[^.\n]{0,30}\b(?:expired|timed ?out|time ?out|invalid|ended|over|terminated)\b|(?:सत्र|सेशन)[^।\n]{0,30}(?:समाप्त|खत्म|ख़त्म|अमान्य)/i
const ROBOT = /captcha|are you (?:a |an )?(?:human|robot)|not a robot|(?:verify|confirm|check)(?:ing)? (?:that )?(?:you are|you're|your browser)|just a moment|unusual traffic|automated (?:access|requests)|रोबोट नहीं/i
const SIGN_IN = /(?:please|must|need to|have to|required to|kindly) (?:first )?(?:log|sign)[ -]?in|(?:log|sign)[ -]?in to (?:continue|view|see|your)|(?:लॉग ?इन|साइन ?इन|लॉगिन) कर/i
const FORM = [/\bpassword\b|पासवर्ड/i, /(?:log|sign)[ -]?in\b|लॉग ?इन|साइन ?इन/i]
const NOT_WORKING = /\b(?:40[134]|50[0234])\b(?! ?(?:sq|m\b|rs|lakh))|(?:page|file|site) (?:was |is |could )?not (?:be )?found|\b(?:temporarily |currently )?unavailable\b|under maintenance|access denied|\bforbidden\b|internal server error|something went wrong|रखरखाव|उपलब्ध नहीं है/i
const EMPTY = /\b(?:no|0|zero) (?:\w+ ){0,3}?(?:records?|results?|tenders?|data|items?|entries|notices?|notifications?|bids?|matches|documents?)\b(?: (?:(?:are|is|was|were|have been|has been) )?(?:found|available|published|listed|to (?:show|display)|at (?:present|this time|the moment)|exist))|nothing (?:was |is )?(?:found|to (?:show|display))|(?:there (?:are|is) (?:currently |at present )?no (?:\w+ ){0,3}?(?:records?|tenders?|notices?|bids?|results?))|कोई (?:\S+ ){0,3}?(?:रिकॉर्ड|निविदा|निविदाएं|परिणाम|सूचना|डेटा|डाटा)[^।\n]{0,30}नही/i

/** A page that holds much text is a page, whatever words stand in it. */
export function kindOf(title: string, text: string): PageKind {
  if (text.length > 3000) return 'normal'
  const all = `${title}\n${text}`
  const top = `${title}\n${text.slice(0, 600)}`
  if (text.length < 1500) {
    if (SESSION.test(top)) return 'session expired'
    if (ROBOT.test(top)) return 'robot check'
  }
  if (EMPTY.test(all)) return 'empty list'
  if (text.length < 1500) {
    if (SIGN_IN.test(top) || FORM.every((f) => f.test(all))) return 'sign in'
    if (NOT_WORKING.test(top)) return 'not working'
  }
  return 'normal'
}
/** Was the page itself seen? */
export const wasSeen = (k: PageKind): boolean => k === 'normal' || k === 'empty list'

const SAYS: Partial<Record<PageKind, string>> = { 'session expired': 'says that the session is over', 'sign in': 'asks to sign in', 'robot check': 'asks whether a person is there', 'not working': 'says that it is not working' }
export function kindNote(k: PageKind): string | null {
  if (k === 'empty list') return 'The site itself says that its list is empty.'
  return SAYS[k] ? `This is not the page itself: the site ${SAYS[k]}. You have not seen what is there. Never say that there is nothing: say that Forge could not look, and why.` : null
}
