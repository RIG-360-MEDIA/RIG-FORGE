/** Why a page, a folder or a mailbox could not be looked at, in words for a person. */
import { dayInWords, NAMES, weekdayOf } from './when'

const WHY: Record<string, string> = {
  'site-does-not-allow-it': 'the site does not allow programs to read this page', 'page-not-allowed': 'Forge may not open the page it leads to', 'inside-address': 'Forge may not open the page it leads to',
  'page-not-there': 'the page is no longer there', 'no-such-site': 'the site is no longer there', 'page-not-reached': 'the site did not answer', 'page-too-slow': 'the site was too slow', 'page-refused-us': 'the site did not let Forge in',
  'page-broken': 'the site has a fault', 'page-too-large': 'the page has become too large', 'not-a-text-page': 'it is no longer a page with text', 'page-says-blank': 'the page came almost without words', 'page-is-empty': 'the page came without any text', 'page-looks-different': 'the page looks quite different from before',
  'page-says-session-expired': 'the site says that the session is over', 'page-says-sign-in': 'the site asks to sign in', 'page-says-robot-check': 'the site asks whether a person is there', 'page-says-not-working': 'the site says that it is not working',
  'folder-too-full': 'there are too many files in the folder', 'google-mail-not-connected': 'your Google mail is not connected', 'google-calendar-not-connected': 'your Google calendar is not connected', 'google-drive-not-connected': 'your Google Drive is not connected', 'no-mail-connected': 'no mail account is connected', 'no-calendar-connected': 'no calendar is connected', 'microsoft-connect-again': 'your sign-in to Microsoft has ended', 'google-connect-again': 'your Google mail must be connected again',
  'google-does-not-allow-this': 'Google does not allow Forge to see your mail', 'closed-for-you': 'an admin has closed this for you', 'switched-off': 'an admin has turned this off',
}
export const whyNot = (code: string): string => WHY[code] ?? 'something went wrong'
/** "Tuesday, 22 December 2026", in India. */
export const sinceDay = (d: Date): string => `${NAMES[weekdayOf(d) - 1]}, ${dayInWords(d)}`
