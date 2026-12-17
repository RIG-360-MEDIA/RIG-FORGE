// Remembered list settings (filters and sort) per person, in this browser.
//
// Trijya asked that the Projects page keep "active projects, A-Z" once chosen
// instead of resetting on every visit (issue of 10 Dec 2026). The choice is
// kept in localStorage under a key that includes the user id, so two people
// sharing a computer keep their own settings. Only values from an allow-list
// are ever read back, so a stale or edited entry can never reach the API.

export type AllowedPrefs = Readonly<Record<string, readonly string[]>>
export type ViewPrefs<A extends AllowedPrefs> = Partial<{ [K in keyof A]: A[K][number] }>

export function viewPrefsKey(view: string, userId: string): string {
  return `rf-view:${view}:${userId}`
}

/** Parse what was stored; anything unknown or malformed is dropped. */
export function cleanViewPrefs<A extends AllowedPrefs>(raw: string | null | undefined, allowed: A): ViewPrefs<A> {
  if (!raw) return {}
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { return {} }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const out: Record<string, string> = {}
  for (const [field, values] of Object.entries(allowed)) {
    const v = (parsed as Record<string, unknown>)[field]
    if (typeof v === 'string' && values.includes(v)) out[field] = v
  }
  return out as ViewPrefs<A>
}

export function loadViewPrefs<A extends AllowedPrefs>(storageKey: string, allowed: A): ViewPrefs<A> {
  try { return cleanViewPrefs(localStorage.getItem(storageKey), allowed) } catch { return {} }
}

export function saveViewPrefs(storageKey: string, prefs: Record<string, string>): void {
  try { localStorage.setItem(storageKey, JSON.stringify(prefs)) } catch { /* storage blocked or full */ }
}
