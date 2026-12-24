/**
 * What an outside service writes about its actions is read by the model, so it may hold no letters a person cannot see.
 * They are taken out of every text. Where such a letter stands in something that must be sent back exactly (a name, a
 * fixed value), the action is left out instead. The admin is told both.
 */
import { noHidden } from './letters'
import type { PluginAction } from './plugins'

/** `cleaned`: hidden letters were taken out of its texts. The others: this action is left out, and why. */
export interface TextNote { action: string; what: 'cleaned' | 'hidden-in-name' | 'hidden-in-detail' | 'name-not-usable' | 'form-not-usable' }

export const hasHidden = (text: string): boolean => noHidden(text) !== text
/** Parts of a form whose words go back to the service as they are. */
const EXACT = new Set(['enum', 'const', 'required', 'dependentRequired', 'x-mcp-header'])

interface Found { value: unknown; cleaned: boolean; exact: boolean }
function cleanForm(v: unknown, exact: boolean): Found {
  if (typeof v === 'string') { const t = noHidden(v); return { value: t, cleaned: t !== v, exact: exact && t !== v } }
  if (Array.isArray(v)) { const all = v.map((x) => cleanForm(x, exact)); return { value: all.map((x) => x.value), cleaned: all.some((x) => x.cleaned), exact: all.some((x) => x.exact) } }
  if (v === null || typeof v !== 'object') return { value: v, cleaned: false, exact: false }
  const all = Object.entries(v).map(([k, x]) => ({ k, ...cleanForm(x, exact || EXACT.has(k)) }))
  return { value: Object.fromEntries(all.map((x) => [x.k, x.value])), cleaned: all.some((x) => x.cleaned), exact: all.some((x) => x.exact || hasHidden(x.k)) }
}

/** The action as it may be shown to the model, or null when it must be left out. */
export function cleanAction(a: PluginAction): { action: PluginAction | null; note: TextNote | null } {
  const name = noHidden(a.name)
  if (name !== a.name) return { action: null, note: { action: name.slice(0, 80), what: 'hidden-in-name' } }
  const form = cleanForm(a.schema, false)
  if (form.exact) return { action: null, note: { action: name, what: 'hidden-in-detail' } }
  const [describe, gives] = [noHidden(a.describe), a.gives === undefined ? undefined : noHidden(a.gives)]
  const cleaned = form.cleaned || describe !== a.describe || gives !== a.gives
  return { action: { ...a, describe, schema: form.value as Record<string, unknown>, ...(gives === undefined ? {} : { gives }) }, note: cleaned ? { action: name, what: 'cleaned' } : null }
}

export function cleanActions(all: readonly PluginAction[]): { actions: PluginAction[]; notes: TextNote[] } {
  const done = all.map(cleanAction)
  return { actions: done.flatMap((d) => (d.action ? [d.action] : [])), notes: done.flatMap((d) => (d.note ? [d.note] : [])) }
}
