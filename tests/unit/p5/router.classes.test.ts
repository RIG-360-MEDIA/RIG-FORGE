// Plan ST5.03.02/03: router v2 gives a source AND a question class (gap B11, RC-X2, MC-12).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { routeQuestion } from '../../../lib/rag/answer-v2/router-v2'
import { QUESTION_CLASSES } from '../../../lib/rag/answer-v2/route-classes'

const CASES: Array<[string, string, string | null]> = [
  // [question, class, source]
  ['FAR for a 200 sq m residential plot in Dehradun', 'table_rule', 'bylaws'],
  ['ground coverage for 500 sq m commercial plot in Lucknow', 'table_rule', 'bylaws'],
  ['front setback for a 300 sq m residential plot in Uttarakhand', 'table_rule', 'bylaws'],
  ['लखनऊ में 300 वर्ग मीटर आवासीय भूखंड पर सेटबैक कितना होगा', 'table_rule', 'bylaws'],
  ['ddun me 300 sqm residential plot pe kitni coverage milegi', 'table_rule', 'bylaws'],
  ['What is the FAR for a residential plot?', 'ambiguous', 'bylaws'],
  ['What is the ground coverage for a hotel?', 'ambiguous', 'bylaws'],
  ['setback kitna hai', 'ambiguous', 'bylaws'],
  ['How much built-up area can I construct on a 300 sq m residential plot in Dehradun?', 'calculation', 'bylaws'],
  ['calculate the maximum built up area for a 1000 sq m commercial plot in Lucknow', 'calculation', 'bylaws'],
  ['How many ECS parking are required for 40 flats in Noida?', 'calculation', 'bylaws'],
  ['300 sqm plot pe kitna construction banega dehradun residential', 'calculation', 'bylaws'],
  ['Compare the setbacks in the 2011 and 2025 Uttarakhand bylaws', 'multi_part_version', 'bylaws'],
  ['What changed in the amended UP building bylaws for FAR?', 'multi_part_version', 'bylaws'],
  ['FAR for 200 sq m residential plot in Dehradun and in Lucknow', 'multi_part_version', 'bylaws'],
  ['FAR and setbacks for a 250 sq m residential plot in Dehradun', 'multi_part_version', 'bylaws'],
  ['What is the definition of a basement in the bylaws?', 'fact', 'bylaws'],
  ['What does the NBC say about fire exits in high rise buildings?', 'fact', 'bylaws'],
  ['Is a stilt floor counted in FAR in Uttarakhand?', 'fact', 'bylaws'],
  ['parking requirement for a hotel on a 1000 sq m plot in Dehradun', 'table_rule', 'bylaws'],
  ['Mussoorie mein 150 gaj residential plot ki ground coverage', 'table_rule', 'bylaws'],
  ['what is the permitted height?', 'ambiguous', 'bylaws'],
  ['What is the difference between FAR and FSI?', 'fact', 'bylaws'],
  ['FAR kya hota hai', 'fact', 'bylaws'],
  ['Difference between the 2011 and 2025 setbacks in Uttarakhand', 'multi_part_version', 'bylaws'],
  ['open space for team lunch on friday', 'out_of_scope', null],
  ['what is the weather today', 'out_of_scope', null],
  ['zoning of the site meeting is at 4 pm', 'out_of_scope', null],
  ['hi, how are you?', 'out_of_scope', null],
  ['remind me to call the client tomorrow', 'out_of_scope', null],
]

test('ST5.03: every class is one of the six', () => {
  for (const [q] of CASES) assert.ok((QUESTION_CLASSES as readonly string[]).includes(routeQuestion(q).class), q)
})

test('ST5.03: class and source of fixed examples (B11 cases, Hindi and romanised forms)', () => {
  const wrong: string[] = []
  for (const [q, cls, src] of CASES) {
    const r = routeQuestion(q)
    if (r.class !== cls || r.source !== src) wrong.push(`${q} -> ${r.source}/${r.class} (want ${src}/${cls}) ${r.reasons.join(',')}`)
  }
  assert.deepEqual(wrong, [])
})

test('ST5.03: a state known from the dropdown is not missing', () => {
  assert.equal(routeQuestion('FAR for a 200 sq m residential plot').class, 'ambiguous')
  assert.equal(routeQuestion('FAR for a 200 sq m residential plot', { state: 'Uttarakhand' }).class, 'table_rule')
})

test('ST5.03: confidence in 0..1 and reasons recorded', () => {
  for (const [q] of CASES) {
    const r = routeQuestion(q)
    assert.ok(r.confidence >= 0 && r.confidence <= 1, q)
    assert.ok(r.reasons.length > 0, q)
  }
})

test('ST5.03: router latency well under the 2 s p95 bound (pure code)', () => {
  const t0 = performance.now()
  for (let k = 0; k < 5; k++) for (const [q] of CASES) routeQuestion(q)
  const per = (performance.now() - t0) / (5 * CASES.length)
  assert.ok(per < 200, `${per} ms per question`)
})
