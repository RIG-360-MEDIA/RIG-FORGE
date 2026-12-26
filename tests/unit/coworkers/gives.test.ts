// Every tool says what it gives back, briefly, and in a form the model can use.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { z } from 'zod'

import { suggestAction } from '../../../lib/coworkers/offer-work'
import { planTool } from '../../../lib/coworkers/plan'
import { teamTool } from '../../../lib/coworkers/team'
import { addedTools } from '../../../lib/coworkers/tools-added'
import { appTools } from '../../../lib/coworkers/tools-apps'
import { autodeskTools } from '../../../lib/coworkers/tools-autodesk'
import { windowActions } from '../../../lib/coworkers/tools-window'
import { browserTools } from '../../../lib/coworkers/tools-browser'
import { dayTools } from '../../../lib/coworkers/tools-day'
import { mailWatchTools } from '../../../lib/coworkers/tools-mail-watch'
import { fileTools } from '../../../lib/coworkers/tools-files'
import { forgeTools } from '../../../lib/coworkers/tools-forge'
import { googleTools } from '../../../lib/coworkers/tools-google'
import { mathTools } from '../../../lib/coworkers/tools-math'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { pcTools } from '../../../lib/coworkers/tools-pc'
import { personTool } from '../../../lib/coworkers/tools-person'
import { pictureTools } from '../../../lib/coworkers/tools-pictures'
import { resultTools } from '../../../lib/coworkers/tools-results'
import { recipeTools } from '../../../lib/coworkers/tools-recipes'
import { siteTools } from '../../../lib/coworkers/tools-site'
import { socialTools } from '../../../lib/coworkers/tools-social'
import { standingTools } from '../../../lib/coworkers/tools-standing'
import { folderTools } from '../../../lib/coworkers/tools-folder'
import { registerTools } from '../../../lib/coworkers/tools-registers'
import { tableTools } from '../../../lib/coworkers/tools-tables'
import { watchTools } from '../../../lib/coworkers/tools-watch'
import { webTools } from '../../../lib/coworkers/tools-web'
import { ToolRegistry, toolsForModel, type ToolDef } from '../../../lib/coworkers/tools'

/** Nothing here runs a tool, so what stands behind them does not matter. */
const none = {} as never
const one = (t: ToolDef | ToolDef[]): ToolDef[] => (Array.isArray(t) ? t : [t])
const registry = new ToolRegistry([
  ...registerTools(none), ...folderTools(none), ...autodeskTools(none, none), ...mathTools(), ...ownTools(none), ...webTools({ forgeHosts: ['forge.example'], kept: none, ask: none, db: none } as never), ...watchTools({ forgeHosts: ['forge.example'], eyes: { folder: none, mail: none } } as never), ...browserTools(none, ['forge.example']), ...siteTools({ hands: none, db: none, forgeHosts: ['forge.example'], look: none }), ...recipeTools({ hands: none, db: none, recipes: none, forgeHosts: ['forge.example'] }), ...appTools(none, windowActions(none)), ...fileTools(none), ...tableTools(none), ...pcTools(none), ...pictureTools(none),
  ...forgeTools(none, none), ...googleTools(none, none, none), ...dayTools(none), ...mailWatchTools(none), ...addedTools(none), ...socialTools(none), ...one(teamTool(none, () => true)), ...one(planTool(none)), ...one(personTool(suggestAction(none))), ...standingTools(none), ...one(resultTools(none)),
])
const names = registry.list().flatMap((t) => Object.keys(t.actions).map((a) => `${t.id}.${a}`))

test('every tool says what it gives, except a question to the person', () => {
  assert.ok(names.length >= 95, `${names.length} tools`)
  const silent = names.filter((n) => { const d = registry.find(...(n.split('.') as [string, string]))!; return !d.returns && !d.waitsForAnswer })
  assert.deepEqual(silent, [])
})

test('the line is short, names no bare "any" as the whole answer, and never says the answer is something else', () => {
  for (const t of toolsForModel(registry, names)) {
    const gives = / Gives ([^]*)\.$/.exec(t.description)?.[1]
    const d = registry.find(...(t.gateName.split('.') as [string, string]))!
    if (d.waitsForAnswer) { assert.equal(gives, undefined, t.gateName); continue }
    assert.ok(gives && gives.length > 3 && gives !== 'any', `${t.gateName}: ${gives}`)
    assert.ok(gives.length <= 260, `${t.gateName} takes ${gives.length} letters`)
  }
})

test('a wrong form is seen, and more than was promised is fine', () => {
  const sum = registry.find('math', 'sum')!.returns!
  assert.ok(sum.safeParse([{ sum: '1+1', answer: 2, extra: true }]).success)
  assert.ok(!sum.safeParse([{ sum: '1+1' }]).success)
  assert.ok(!sum.safeParse({ answer: 2 }).success)
  assert.ok(z.toJSONSchema(sum))
})

test('everything that changes or sends can be looked up afterwards, or says in writing why not', () => {
  const effects = names.map((n) => [n, registry.find(...(n.split('.') as [string, string]))!] as const).filter(([, d]) => ['C', 'S', 'X'].includes(d.risk) && !d.waitsForAnswer)
  assert.ok(effects.length >= 30, `${effects.length}`)
  assert.deepEqual(effects.filter(([, d]) => !d.check && !(d.cannotCheck && d.cannotCheck.length > 20)).map(([n]) => n), [])
  assert.deepEqual(effects.filter(([, d]) => d.check && d.cannotCheck).map(([n]) => n), [], 'not both')
  assert.deepEqual(effects.filter(([, d]) => d.cannotCheck).map(([n]) => n).sort(), ['added.change', 'added.remove', 'added.send', 'apps.press', 'apps.pressat', 'forms.submit'], 'no quiet additions to this list')
})
