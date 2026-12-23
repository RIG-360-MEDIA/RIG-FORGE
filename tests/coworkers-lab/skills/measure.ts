/** Counts how often the program chooses the right ready skill for what people write. */
import { chooseSkills, type Choice } from '../../../lib/coworkers/skill-choose'
import { SAYS } from '../../../lib/coworkers/skill-says'
import { BUILT_IN } from '../../../lib/coworkers/skills-list'
import { REQUESTS, type Request } from './requests'

export const READY: readonly Choice[] = BUILT_IN.map((s) => ({ id: s.id, name: s.name, useWhen: s.useWhen, says: SAYS[s.id] ?? [] }))

export interface Counted { fits: number; first: number; among: number; none: number; noneRight: number; wrong: string[] }
export function measure(half: Request['half'], skills: readonly Choice[] = READY): Counted {
  const c: Counted = { fits: 0, first: 0, among: 0, none: 0, noneRight: 0, wrong: [] }
  for (const r of REQUESTS.filter((x) => x.half === half)) {
    const got = chooseSkills(r.say, skills)
    const ids = got.map((g) => g.skill.id)
    const right = r.want.length === 0 ? ids.length === 0 : r.want.includes(ids[0] ?? '')
    if (r.want.length === 0) { c.none += 1; c.noneRight += right ? 1 : 0 }
    else { c.fits += 1; c.first += right ? 1 : 0; c.among += ids.some((i) => r.want.includes(i)) ? 1 : 0 }
    if (!right) c.wrong.push(`${r.say} | wanted ${r.want.join() || 'none'} | got ${got.map((g) => `${g.skill.id} ${g.score.toFixed(1)}`).join(', ') || 'none'}`)
  }
  return c
}
