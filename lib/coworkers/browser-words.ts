/** What a coworker does next when something on a website did not work. Pure words, used by words.ts. */
export const SITE_NEXT: ReadonlyArray<[RegExp, string]> = [
  [/^(?:look-again|page-moved|another-name|no-such-number|no-such-field)/, 'The page is not as you last saw it, or the name is not exact. Look with site__look, then use the new page name, number and field name.'],
  [/^(?:no-page-open|page-was-closed|browser-was-closed|browser-stopped)/, 'The page is closed. Open it again with site__open.'],
  [/^person-is-using-it/, 'The person has the mouse in this browser now. Ask with person__help to be told when they are done. Then look again.'],
  [/^(?:person-fills-this|person-sends-this|robot-check)/, 'Only the person can do this. Ask them with person__help, then look again.'],
  [/^cookies-not-accepted/, 'Cookies are never accepted for the person. Go on without it.'],
  [/^typed-text-waiting/, 'There is typed text on this page that was not sent. Send it with site__send, or open the page afresh.'],
  [/^site-busy-with-another-job/, 'Another job of this person waits on this site for a yes. Do other parts first and try again later.'],
  [/^this-is-a-field/, 'Use site__type for a field.'],
  [/^is-off/, 'This button is off. Something on the page must be filled in first.'],
  [/^(?:nothing-would-be-sent|it-only-went-on)/, 'This button sends nothing. Look at the page and go on with site__press.'],
  [/^more-than-one/, 'This button sends several things at once, and one yes cannot cover them. Ask the person with person__help to press it.'],
  [/^use-attach/, 'Use site__attach for a file field.'],
  [/^no-such-choice/, 'Use one of the choices exactly as it is written there.'],
  [/^own-browser-not-set-up/, 'Forge has no browser of its own here. Open the page with browser "person".'],
  [/^(?:own-browser|browsers-busy|took-too-long)/, 'The browser did not answer in time. Try once more, or go on without it and say so.'],
]
