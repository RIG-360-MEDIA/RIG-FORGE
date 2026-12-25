/** The page came with a fault, or did not come. After a send this is the most important line of all. */
export function faultNote(fault: string, sent: boolean): string {
  if (sent) return `It was sent, but the site answered with a fault (${fault}). It may not have taken it. Look on the site whether it is there before you say so, and do not send it again.`
  if (fault === 'page-too-slow') return 'The next page has not come. Look again with site__look, or go back with site__back.'
  if (fault === 'page-not-there') return 'The site says that this page is not there. Go back with site__back, or look for it another way.'
  if (fault === 'page-refused-us') return 'The site did not let this browser in. Do not try it again and again. Go back with site__back, or ask the person.'
  return `This is not the page you wanted: the site did not answer properly (${fault}). Go back with site__back, or try later.`
}

/** What a coworker does next when something on a website did not work. Pure words, used by words.ts. */
export const SITE_NEXT: ReadonlyArray<[RegExp, string]> = [
  [/^(?:look-again|page-moved|another-name|no-such-number|no-such-field)/, 'The page is not as you last saw it, or the name is not exact. Look with site__look, then use the new page name, number and field name.'],
  [/^(?:no-page-open|page-was-closed|browser-was-closed|browser-stopped)/, 'The page is closed. Open it again with site__open.'],
  [/^person-is-using-it/, 'The person has the mouse in this browser now. Ask with person__help to be told when they are done. Then look again.'],
  [/^(?:person-fills-this|person-sends-this|robot-check)/, 'Only the person can do this. Ask them with person__help, then look again.'],
  [/^cookies-not-accepted/, 'Cookies are never accepted for the person. Go on without it.'],
  [/^no-such-recipe/, 'There are no such ready steps. Work through the site yourself with site__open.'],
  [/^missing-values/, 'Give a value for each of these names, or ask the person.'],
  [/^(?:nothing-done-on-a-site|not-one-way|too-few-steps|too-many-steps|not-pressed)/, 'What you did here cannot be made into ready steps. Go on without it.'],
  [/^several-have-this-name/, 'More than one field has this name. Use the number of the field instead of its name.'],
  [/^typed-text-waiting/, 'There is typed text on this page that was not sent. Send it with site__send. Or open the page afresh and choose in lists with site__choose before you type anything.'],
  [/^site-busy-with-another-job/, 'Another job of this person waits on this site for a yes. Do other parts first and try again later.'],
  [/^this-is-a-field/, 'Use site__type for a field, or site__choose for a list that fills another one.'],
  [/^no-page-offered/, 'The person has not offered a page. Ask them with person__help to open it in their Chrome, press the Forge add-on there, then "Let a coworker help on this page", and choose this job.'],
  [/^page-is-for-another-job/, 'The person offered this page to another job. If it was meant for you, ask them with person__help to offer it again and choose this job.'],
  [/^nobody-sits-at-this-job/, 'This job runs by itself, so it never gets a page the person has open. Go on without it, and say so in your answer.'],
  [/^page-keeps-a-line-open/, 'This page cannot be taken as it is: it keeps a line to its site open. Open its address with site__open and browser "person" instead. What they typed stays in their tab.'],
  [/^nothing-stands-there/, 'Nothing stands at this place any more. Take a new picture with site__see.'],
  [/^write-the-date-like/, 'Write the date like 15 March 2027.'],
  [/^(no-calendar-came|no-way-to-the-month)/, 'The calendar of this field did not work. Press the field with site__press and choose in it, or ask the person with person__help.'],
  [/^(this-day-is-not-there|this-day-cannot-be-chosen)/, 'The site does not offer this day. Look which days it offers, or ask the person.'],
  [/^not-a-list/, 'This is no list to choose from. Use site__type for a field.'],
  [/^entry-needs-a-yes/, 'This entry only goes to the site after a yes. Put it in with site__type. If the site waits for it, use site__send with the number of the list.'],
  [/^is-off/, 'This button is off. Something on the page must be filled in first.'],
  [/^(?:nothing-would-be-sent|it-only-went-on)/, 'This button sends nothing. Look at the page and go on with site__press.'],
  [/^new-window-only/, 'This button sends from a new window of its own, and what is in it cannot be shown to the person first. Ask the person with person__help to press it.'],
  [/^more-than-one/, 'This button sends several things at once, and one yes cannot cover them. Ask the person with person__help to press it.'],
  [/^nothing-was-sent/, 'Nothing went out this time. Look at the page: something may still be missing on it, or the site did not allow it.'],
  [/^use-attach/, 'Use site__attach for a file field.'],
  [/^(?:does-not-fit|this value does not fit this field)/, 'Nothing was filled in. Write the value the way the field takes it. If a date can be read in two ways, look again which day is meant, or ask the person.'],
  [/^no-such-choice/, 'Use one of the choices exactly as it is written there.'],
  [/^own-browser-not-set-up/, 'Forge has no browser of its own here. Open the page with browser "person".'],
  [/^own-browser-used-too-much/, 'This browser has loaded more than it may. Open only what you need, and say what you could not see.'],
  [/^(?:own-browser|browsers-busy|took-too-long)/, 'The browser did not answer in time. Try once more, or go on without it and say so.'],
]
