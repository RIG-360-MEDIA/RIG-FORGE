/**
 * What a message may be answered from. Payments, the calendar and mail are
 * private: only in a private chat, and the calendar and mail only when the
 * message asks for them. The app decides this and writes it into the slip; the
 * engine can not widen it.
 */
export type Private = 'payments' | 'calendar' | 'mail'

const CALENDAR = /\b(?:calendar|appointments?|my schedule|(?:am i|are we) (?:free|busy))\b|(?<!minutes of (?:the )?)\bmeetings?\b(?!\s+(?:minutes|notes|room|hall))|मीटिंग|कैलेंडर/i
const MAIL = /\b(?:e-?mails?|mails?|inbox|gmail)\b|ईमेल|(?<![\p{L}\p{M}])मेल(?![\p{L}\p{M}])/iu
const MONEY = /\b(?:payments?|outstanding|receivables?|invoices?|bakaya|bhugtan|paisa|paise|dues|billing|billed|money)\b|भुगतान|बकाया|पैसे/i
const FEE = /\bfees?\b/i
const OF_CLIENTS = /\b(?:projects?|clients?|received|pending|billed|collected)\b/i
/** Fees of an authority are a question about rules, not about the firm's money. */
const AUTHORITY = /\b(?:sanction|scrutiny|compounding|authority|municipal|permit|approval|development charges?|licen[cs]e)\b/i

export function privateIn(question: string): Set<Private> {
  const found = new Set<Private>()
  if (CALENDAR.test(question)) found.add('calendar')
  if (MAIL.test(question)) found.add('mail')
  if (!AUTHORITY.test(question) && (MONEY.test(question) || (FEE.test(question) && OF_CLIENTS.test(question)))) found.add('payments')
  return found
}

/** The numbers of the fixed questions (./ask) this message may be answered with. */
export function allowedAsks(question: string, isPrivate: boolean): number[] {
  const open = [1, 2, 3, 4, 5]
  if (!isPrivate) return open
  const asked = privateIn(question)
  return [...open, 6, ...(asked.has('calendar') ? [8] : []), ...(asked.has('mail') ? [9] : [])]
}
