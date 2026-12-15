/**
 * Which rule lookups a question asks for (gap D1, RC8): the rules database
 * answers a numeric bylaw question first only when the question is ONE plain
 * lookup: one parameter, one use, the plot area and road width if given, no
 * comparison, history or arithmetic. Anything else goes to the normal
 * (document) path, which can explain, compare and compute.
 */
import type { QueryConstraints, UseKey } from '@/lib/rag/query-match'

import type { AreaType, RuleParameter } from './find-rule'

export interface RuleLookupPlan {
  parameters: RuleParameter[]
  useType: UseKey
  /** The question's own words for the use ("hospital"), to pick a sub-use row. */
  useWords: string[]
  plotAreaSqm: number | null
  roadWidthM: number | null
  terrain: 'plains' | 'hills' | null
  /** Built-up (old) or non-built-up (new) area, when the question names one (UP 2025). */
  areaType: AreaType | null
}

const B = String.raw`(?<![\p{L}\p{M}\p{N}])`
const E = String.raw`(?![\p{L}\p{M}\p{N}])`
const words = (list: string[]) => new RegExp(`${B}(?:${list.join('|')})${E}`, 'iu')

/** Comparison, history, amendment or arithmetic: the document path handles these. */
const NOT_A_LOOKUP = words([
  'vs\\.?', 'versus', 'compare[ds]?', 'comparison', 'difference', 'differ', 'both', 'each of', 'history', 'historical',
  'earlier', 'older', 'previous', 'previously', 'before', 'until', 'changed?', 'amend(?:ed|ment|ments)?',
  'calculate', 'calculation', 'compute', 'how many', 'how much (?:area|floor|built)', 'total', 'built-?up area', 'number of',
  'exceed', 'can i', 'may i', 'why', 'how is', 'how are', 'explain', 'purchasable', 'premium', 'tdr',
  'additional', 'incentive', 'bonus', 'basement', 'stilt', 'mezzanine', 'corner', 'existing', 'regulari[sz]', 'compound',
  'तुलना', 'अंतर', 'पहले', 'पुराने', 'संशोधन', 'कितने', 'कुल', 'गणना',
])
const FRONT = words(['front', 'आगे', 'अग्र', 'सामने'])
const REAR = words(['rear', 'back', 'पीछे', 'पृष्ठ'])
const SIDE = words(['sides?', 'side setbacks?', 'पार्श्व', 'बगल', 'साइड'])
const HILLS = words(['hills?', 'hilly', 'hill areas?', 'hill towns?', 'hill stations?', 'पर्वतीय', 'पहाड़ी', 'पहाड़'])
const PLAINS = words(['plains?', 'plain areas?', 'मैदानी'])
// "in a built-up area" is where the plot is, not a quantity ("how much
// built-up area"): it is read as the area type and kept out of NOT_A_LOOKUP.
const NON_BUILT = /(?<![\p{L}\p{M}])non[\s-]*built(?:[\s-]*up)?(?:\s+(?:areas?|zones?|parts?))?(?![\p{L}\p{M}])/giu
const BUILT_PLACE = /(?<![\p{L}\p{M}])(?:in|within|for)\s+(?:an?|the)\s+built[\s-]*up\s+(?:areas?|zones?|parts?)(?![\p{L}\p{M}])/giu
const BASE_FAR = words(['base', 'basic'])
const MAX_FAR = words(['max\.?', 'maximum'])

const TOPIC_PARAMETER: Record<string, RuleParameter> = { far: 'far', coverage: 'ground_coverage', height: 'height', parking: 'parking' }
const LOOKUP_TOPICS = new Set(['far', 'coverage', 'height', 'parking', 'setback'])

export function ruleLookupPlan(question: string, c: QueryConstraints): RuleLookupPlan | null {
  const q = question.normalize('NFC')
  const nonBuilt = q.search(NON_BUILT) >= 0
  const built = q.search(BUILT_PLACE) >= 0
  if (nonBuilt && built) return null
  if (NOT_A_LOOKUP.test(q.replace(NON_BUILT, ' ').replace(BUILT_PLACE, ' '))) return null
  // One or more of FAR, coverage, height, setbacks ("maximum FAR, coverage
  // and height"): each must resolve from one row set. Parking stands alone.
  if (!c.topics.length || c.topics.some((t) => !LOOKUP_TOPICS.has(t))) return null
  if (c.topics.includes('parking') && c.topics.length > 1) return null
  if (c.uses.length !== 1) return null
  // A building height in the question is a condition the rows do not carry.
  if (c.height !== null) return null
  // Parking for a stated plot is arithmetic (ECS per 100 sq m x area): document path.
  if (c.topics.includes('parking') && (c.area !== null || c.road !== null)) return null
  const parameters: RuleParameter[] = []
  for (const topic of c.topics) {
    if (topic === 'far') {
      // UP 2025 prints a base and a maximum FAR: "max FAR" is not the base.
      const base = BASE_FAR.test(q), max = MAX_FAR.test(q)
      parameters.push(...(max && base ? ['far', 'far_max'] : max ? ['far_max'] : ['far']) as RuleParameter[])
      continue
    }
    if (topic !== 'setback') {
      parameters.push(TOPIC_PARAMETER[topic]!)
      continue
    }
    const f = FRONT.test(q), r = REAR.test(q), s = SIDE.test(q)
    if ([f, r, s].filter(Boolean).length > 1) return null
    parameters.push(...(f ? ['setback_front'] : r ? ['setback_rear'] : s ? ['setback_side1', 'setback_side2'] : ['setback_front', 'setback_rear', 'setback_side1', 'setback_side2']) as RuleParameter[])
  }
  const hills = HILLS.test(q), plains = PLAINS.test(q)
  if (hills && plains) return null
  return {
    parameters,
    useType: c.uses[0]!,
    useWords: c.useWords,
    plotAreaSqm: c.area,
    roadWidthM: c.road,
    terrain: hills ? 'hills' : plains ? 'plains' : null,
    areaType: nonBuilt ? 'non_built_up' : built ? 'built_up' : null,
  }
}
