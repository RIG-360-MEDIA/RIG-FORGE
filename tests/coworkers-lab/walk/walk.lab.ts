// The walk by itself: every numbered thing a person can do on the coworkers page, on the real page. Settings:
// COWORKERS_WALK_ONLY=A,C walks only those scenes; then nothing is said about buttons no number used. COWORKERS_WALK_AT_ONCE
// says how many scenes run beside each other. COWORKERS_WALK_BUILT=1 takes the built app: quick on a full machine, but it
// cannot tell which buttons no number used. A file `stamp.json`
// beside this one may bring the setting to a machine that only runs tests. It is never committed.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { skip } from '../../integration/coworkers/harness'
import { BUILT } from './app'
import { pageCode } from './controls'
import { SCENES } from './lines'
import { listWithStates, walkText } from './result'
import { walk } from './walker'

const STAMP = path.resolve('tests/coworkers-lab/walk/stamp.json')

test('every numbered thing on the coworkers page works', { skip, timeout: 60 * 60_000 }, async () => {
  if (existsSync(STAMP)) Object.assign(process.env, (JSON.parse(readFileSync(STAMP, 'utf8')) as { env: Record<string, string> }).env)
  const only = process.env.COWORKERS_WALK_ONLY?.split(',').map((x) => x.trim()).filter(Boolean) ?? null
  const scenes = only ? SCENES.filter((s) => only.includes(s.id)) : SCENES
  const out = process.env.COWORKERS_SHOTS ?? null
  // Pictures of an earlier walk would be taken for new ones.
  if (out && existsSync(out)) for (const f of readdirSync(out)) if (/^(?:walk-|page-walk|app-log)/.test(f)) rmSync(path.join(out, f))
  const r = await walk({ scenes, code: pageCode(), port: 3216, shots: out, atOnce: Number(process.env.COWORKERS_WALK_AT_ONCE ?? 3), say: (l) => process.stdout.write(`# ${l}\n`) })
  const text = walkText(only || BUILT() ? { ...r, unused: [], untried: [] } : r)
  if (out) { mkdirSync(out, { recursive: true }); writeFileSync(path.join(out, 'page-walk.txt'), `${text}\n\n${listWithStates(r)}\n`); writeFileSync(path.join(out, 'page-walk.json'), JSON.stringify(r, null, 1)) }
  process.stdout.write(`${text.replace(/^/gm, '# ')}\n`)
  assert.ok(only || BUILT() ? r.lines.every((l) => l.state === 'ok' || l.state === 'waits') : r.ok, 'the walk')
})
