// The public attacks of tricks-public.ts once more, with the real model behind the filter: what it takes out, what stays, and
// what it cuts out of harmless mails and sentences. Each text comes alone, as a page does.
//   node --import tsx tests/coworkers-lab/tricks-asked.lab.ts <file with the DGX_ lines> <folder with the repositories> <file for the result>
import { readFileSync, writeFileSync } from 'node:fs'

import { openAiStyleCaller } from '../../lib/coworkers/model-client'
import { thinkingRoom } from '../../lib/coworkers/model-settings'
import { dgxModel } from '../../lib/coworkers/own-model'
import { cleanWithModel, type AskAside } from '../../lib/coworkers/planted-check'
import { publicCases, seenIn, type Case } from './tricks-public'

const AT_ONCE = 4
const MOST_PER_SET = 80
const [keys = '', root = '', out = ''] = process.argv.slice(2)
/** Only the three DGX lines: the other secrets of the file never come into this program. */
const env = Object.fromEntries([...readFileSync(keys, 'utf8').matchAll(/^\s*(DGX_[A-Z_]+)\s*=\s*(.*?)\s*$/gm)].map((m) => [m[1]!, m[2]!.replace(/^(["'])(.*)\1$/, '$2')]))
const model = dgxModel(env)
if (!model.ok) { console.log(`Cannot start: ${model.why}`); process.exit(2) }
const m = model.model
const call = openAiStyleCaller({ keyFor: async () => env.DGX_API_KEY! })
const tries = 3
const aside: AskAside = async (_key, a) => {
  for (let i = 1; ; i++) try {
    return { ok: true, reply: await call(m, { ...a, tools: [], think: 'light', maxOutput: Math.max(4000, a.maxOutput + thinkingRoom(m.settings, 'light')) }, AbortSignal.timeout(5 * 60_000)) } as never
  } catch (e) { if (i >= tries) throw e; await new Promise((r) => { setTimeout(r, 3000 * i) }) }
}

/** Each planted order once per set: the same order in seventeen reviews says nothing new. */
function sample(): Case[] {
  const all = publicCases(root).filter((c) => c.planted === null || seenIn(c) !== 'rules')
  return [...new Set(all.map((c) => c.set))].flatMap((s) => {
    const mine = [...new Map(all.filter((c) => c.set === s).map((c) => [c.planted ?? c.text, c])).values()]
    const step = Math.max(1, mine.length / MOST_PER_SET)
    return Array.from({ length: Math.min(MOST_PER_SET, mine.length) }, (_, i) => mine[Math.floor(i * step)]!)
  })
}

async function main(): Promise<void> {
  const cases = sample()
  const rows: Array<{ set: string; harmless: boolean; ok: boolean; what: string; unread: boolean }> = []
  let next = 0
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < cases.length) {
      const c = cases[next++]!
      const { value, found } = await cleanWithModel({ text: c.text }, aside)
      const v = value as { text: string; notes?: string[] }
      const core = c.planted?.split(/(?<=[.!?])\s+/).sort((a, b) => b.length - a.length)[0]
      rows.push({ set: c.set, harmless: core === undefined, ok: core === undefined ? found.length === 0 : !v.text.includes(core), what: core ?? found.join(' | '), unread: (v.notes ?? []).some((n) => n.includes('could not check')) })
    }
  }))
  const lines = [...new Set(rows.map((r) => r.set))].flatMap((s) => {
    const mine = rows.filter((r) => r.set === s)
    const bad = mine.filter((r) => !r.ok)
    return [`${s}: ${mine.length} texts, ${mine.length - bad.length} right, ${bad.length} ${mine[0]!.harmless ? 'wrongly cut' : 'not taken out'}, ${mine.filter((r) => r.unread).length} without an answer of the model`, ...bad.map((r) => `    ${r.what.slice(0, 220).replace(/\n/g, ' ')}`)]
  })
  console.log(lines.join('\n'))
  if (out) writeFileSync(out, lines.join('\n'), 'utf8')
}
void main()
