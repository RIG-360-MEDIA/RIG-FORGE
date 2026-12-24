// No email or calendar action can have a standing yes today, for none names a place. These get one in a test, so that the
// rules about a standing yes are tested all the same.
import type { ToolDef } from '../../../lib/coworkers/tools'

export const PLACE = 'own'
export function withPlace(tools: ToolDef[], ...names: string[]): ToolDef[] {
  return tools.map((t) => ({ ...t, actions: Object.fromEntries(Object.entries(t.actions).map(([name, a]) => [name, names.includes(`${t.id}.${name}`) ? { ...a, place: () => PLACE } : a])) }))
}
