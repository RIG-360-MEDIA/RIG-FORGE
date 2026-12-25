// Why one small job takes the time it takes: every question to the real model, with how long it took and what came back.
//   node --import tsx tests/coworkers-lab/dgx-job.lab.ts <file with the DGX_ lines> [times]
//   node --import tsx tests/coworkers-lab/dgx-job.lab.ts http://127.0.0.1:18465/v1 [times]     (Qwen, while the DGX is off)
import { readFileSync } from 'node:fs'

import { runEngine } from '../../lib/coworkers/engine'
import { openAiStyleCaller } from '../../lib/coworkers/model-client'
import { thinkingRoom } from '../../lib/coworkers/model-settings'
import { dgxModel, qwenModel } from '../../lib/coworkers/own-model'

async function main(): Promise<void> {
  const from = process.argv[2]!
  const qwen = from.startsWith('http')
  const env = qwen ? {} : Object.fromEntries([...readFileSync(from, 'utf8').matchAll(/^\s*(DGX_[A-Z_]+)\s*=\s*(.*?)\s*$/gm)].map((m) => [m[1]!, m[2]!.replace(/^(["'])(.*)\1$/, '$2')]))
  const found = qwen ? qwenModel({ QWEN_BASE_URL: from, QWEN_MODEL: 'qwen3.8-27b-q4_k_m' }) : dgxModel(env)
  if (!found.ok) throw new Error(found.why)
  const m = found.model
  const call = openAiStyleCaller({ keyFor: async () => (qwen ? null : env.DGX_API_KEY!) })
  for (let i = 0; i < Number(process.argv[3] ?? 1); i++) {
    const began = Date.now()
    const r = await runEngine({ instructions: 'You are a careful coworker. Use the tools. Say only what the tools showed you.', goal: 'Find out the opening hours of the site store in Kothrud and write them into a file called hours.txt.', tools: [
      { gateName: 'web.search', description: 'Searches and gives back text.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }, risk: 'R' },
      { gateName: 'files.make', description: 'Makes a text file.', parameters: { type: 'object', properties: { name: { type: 'string' }, text: { type: 'string' } }, required: ['name', 'text'] }, risk: 'D' },
    ] }, {
      askModel: async (k, a) => {
        const t = Date.now()
        const think = a.think ?? 'normal'
        const reply = await call(m, { ...a, tools: a.tools ?? [], think, maxOutput: a.maxOutput + thinkingRoom(m.settings, think) }, AbortSignal.timeout(10 * 60_000))
        console.log(`  ${k} think=${think} ${((Date.now() - t) / 1000).toFixed(1)} s, in ${reply.tokensIn} out ${reply.tokensOut}, ${reply.finish}: ${reply.toolCalls.map((c) => `${c.name}${c.args}`).join(' ') || reply.text.replace(/\s+/g, ' ').slice(0, 300)}`)
        if (reply.text.trim() !== '') console.log(`     text: ${reply.text.replace(/\s+/g, ' ').slice(0, 400)}`)
        if (k !== 't1') console.log(`     asked last: ${a.messages.at(-1)!.text.replace(/\s+/g, ' ').slice(0, 260)}`)
        return { ok: true, reply, modelId: m.id, nearLimit: false }
      },
      act: async (k, group, action) => ({ status: 'done', actionId: k, result: `${group}.${action}` === 'web.search' ? { found: 'https://store.example/kothrud: The site store in Kothrud is open from 7:30 to 16:45, closed on Tuesday.' } : { made: true } }),
    })
    console.log(`${r.state} in ${((Date.now() - began) / 1000).toFixed(1)} s: ${(r as { answer?: string }).answer?.slice(0, 300) ?? ''}\n`)
  }
}

void main()
