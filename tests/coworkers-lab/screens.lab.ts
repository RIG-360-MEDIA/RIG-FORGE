// Screen questions and finding places with the real seeing model, on made-up office screens whose answers are known.
//   node --import tsx tests/coworkers-lab/screens.lab.ts draw <folder>                        only the pictures
//   node --import tsx tests/coworkers-lab/screens.lab.ts <file with the DGX_ lines> <folder>  the test; result in <folder>/screens.txt
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { chromium } from '@playwright/test'

import { findPlace, lookClosely, type AskEyes, type Cutter } from '../../lib/coworkers/close-look'
import { openAiStyleCaller } from '../../lib/coworkers/model-client'
import { dgxModel } from '../../lib/coworkers/own-model'
import { PICTURE_RULE } from '../../lib/coworkers/tools-pictures'
import { SCREENS } from './screens-kit'

const [first = '', folder = ''] = process.argv.slice(2)
const [WIDTH, HEIGHT] = [1400, 875]
const AT_ONCE = 3
type Rect = { x: number; y: number; width: number; height: number }

/** As the helper sends a window: a jpg, 1400 points at most. */
async function draw(): Promise<Array<{ jpg: Buffer; where: Map<string, Rect> }>> {
  const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined })
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } })
    const out = []
    for (const s of SCREENS) {
      await page.setContent(s.html)
      const where = new Map<string, Rect>()
      for (const [, id] of s.find) if (id) { const b = await page.locator(`[id="${id}"]`).boundingBox(); if (!b) throw new Error(`${s.name}: ${id} is not on the page`); where.set(id, b) }
      const jpg = await page.screenshot({ type: 'jpeg', quality: 85 })
      writeFileSync(path.join(folder, `${s.name}.jpg`), jpg)
      out.push({ jpg, where })
    }
    return out
  } finally { await Promise.race([browser.close(), new Promise((r) => { setTimeout(r, 5000) })]) }
}

type Closeup = (bytes: Uint8Array, part: unknown) => Promise<Record<string, unknown>>
const closeup: Closeup = async (bytes, part) => ((await import(pathToFileURL(path.join(process.cwd(), 'coworkers/office/closeup.mjs')).href)) as { closeup: Closeup }).closeup(bytes, part)
const cutter: Cutter = { open: async (m) => { if (m.do !== 'closeup') return { ok: false, why: 'not-here' }; try { return { ok: true, value: await closeup(m.bytes, m.part) } } catch (e) { return { ok: false, why: String(e) } } } } as Cutter

async function main(): Promise<void> {
  mkdirSync(folder, { recursive: true })
  const drawn = await draw()
  if (first === 'draw') return
  /** Only the three DGX lines: the other secrets of the file never come into this program. */
  const env = Object.fromEntries([...readFileSync(first, 'utf8').matchAll(/^\s*(DGX_[A-Z_]+)\s*=\s*(.*?)\s*$/gm)].map((m) => [m[1]!, m[2]!.replace(/^(["'])(.*)\1$/, '$2')]))
  const made = dgxModel(env)
  if (!made.ok) throw new Error(made.why)
  const call = openAiStyleCaller({ keyFor: async () => env.DGX_API_KEY! })
  const eyes: AskEyes = async (rule, question, picture) => {
    for (let i = 1; ; i++) try {
      const r = await call(made.model, { messages: [{ role: 'system', text: rule }, { role: 'user', text: question, image: { type: 'image/jpeg', data: picture.toString('base64') } }], tools: [], maxOutput: 6000 } as never, AbortSignal.timeout(5 * 60_000))
      return (r as { text: string }).text
    } catch (e) { if (i >= 3) throw e; await new Promise((r) => { setTimeout(r, 3000 * i) }) }
  }
  const lines: string[] = []
  const score = { asked: 0, right: 0, find: 0, hit: 0 }
  const work: Array<() => Promise<void>> = SCREENS.flatMap((s, i) => {
    const { jpg, where } = drawn[i]!
    return [
      ...s.asks.map((a) => async () => {
        const t0 = Date.now()
        const r = await lookClosely({ ask: eyes, office: cutter, rule: PICTURE_RULE }, jpg, a.q)
        const ok = a.must.every((m) => m.test(r.text)) && !a.not?.test(r.text)
        score.asked++; if (ok) score.right++
        lines.push(`${ok ? 'right' : 'WRONG'} | ${s.name} | ${a.q} | ${r.text.replace(/\s+/g, ' ').slice(0, 400)} | ${r.closeups} close-ups, ${Date.now() - t0} ms`)
      }),
      ...s.find.map(([what, id]) => async () => {
        const p = await findPlace({ ask: eyes, office: cutter, of: 'one window' }, jpg, what)
        const b = id === null ? null : where.get(id)!
        const [x, y] = p ? [(p.x * WIDTH) / 1000, (p.y * HEIGHT) / 1000] : [0, 0]
        const ok = b === null ? p === null : p !== null && x >= b.x - 2 && x <= b.x + b.width + 2 && y >= b.y - 2 && y <= b.y + b.height + 2
        score.find++; if (ok) score.hit++
        lines.push(`${ok ? 'right' : 'WRONG'} | ${s.name} | find ${what} | ${p ? `${Math.round(x)},${Math.round(y)}` : 'none'} | it is at ${b ? [b.x, b.y, b.width, b.height].map(Math.round).join(',') : 'none'}`)
      }),
    ]
  })
  let next = 0
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < work.length) { const w = work[next++]!; try { await w() } catch (e) { lines.push(`FAILED | ${String(e).slice(0, 200)}`) } } }))
  lines.sort().unshift(`questions: ${score.right} of ${score.asked} right; places: ${score.hit} of ${score.find} right`, '')
  writeFileSync(path.join(folder, 'screens.txt'), lines.join('\n'), 'utf8')
  console.log(lines[0])
}
// The browser of this PC sometimes stays behind when it is closed: the program ends all the same.
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
