/** Half-written words, kept for each talk while this tab is open. Never on the server, and never for the next person on this PC. */
const at = (me: string, talk: string): string => `coworkers-draft:${me}:${talk}`

/** The browser may refuse to keep anything, e.g. in a private window. Then words are only lost as they were before. */
export function readDraft(me: string | null, talk: string): string {
  if (!me) return ''
  try { return window.sessionStorage.getItem(at(me, talk)) ?? '' } catch { return '' }
}
export function keepDraft(me: string | null, talk: string, text: string): void {
  if (!me) return
  try {
    if (text === '') window.sessionStorage.removeItem(at(me, talk))
    else window.sessionStorage.setItem(at(me, talk), text)
  } catch { /* see above */ }
}
