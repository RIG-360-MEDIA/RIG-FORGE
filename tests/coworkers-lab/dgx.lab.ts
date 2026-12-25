// The real model on the DGX, asked by the same code that the coworkers use. Made-up questions only, one after the other.
//   node --import tsx tests/coworkers-lab/dgx.lab.ts [file with the DGX_ lines, else .env]
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

import { runEngine } from '../../lib/coworkers/engine'
import { openAiStyleCaller, sizeReader } from '../../lib/coworkers/model-client'
import { ModelFault, type ModelAsk, type ModelReply } from '../../lib/coworkers/model-door'
import { offNow, opensAt } from '../../lib/coworkers/model-hours'
import { thinkingRoom, type Think } from '../../lib/coworkers/model-settings'
import { dgxModel } from '../../lib/coworkers/own-model'
import { LOOK_RULES, readLook } from '../../lib/coworkers/second-look'

const RED = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsEty/SMZxwi+hcEKLNO+FgEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQGBywI0tEEAQMmdlAAAAABJRU5ErkJggg=='

/** Only the three DGX lines: the other secrets of the file never come into this program. */
function dgxLines(file: string): Record<string, string> {
  if (!existsSync(file)) return {}
  return Object.fromEntries([...readFileSync(file, 'utf8').matchAll(/^\s*(DGX_[A-Z_]+)\s*=\s*(.*?)\s*$/gm)].map((m) => [m[1]!, m[2]!.replace(/^(["'])(.*)\1$/, '$2')]))
}

const env = { ...dgxLines(process.argv[2] ?? '.env'), ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('DGX_'))) }
const found = dgxModel(env)
if (!found.ok) { console.log(`Cannot start: ${found.why}`); process.exit(2) }
const m = found.model
const keyFor = async (): Promise<string> => env.DGX_API_KEY!
const call = openAiStyleCaller({ keyFor })

async function ask(a: Partial<ModelAsk> & { think: Think }): Promise<ModelReply> {
  return call(m, { messages: [], tools: [], ...a, maxOutput: (a.maxOutput ?? 1000) + thinkingRoom(m.settings, a.think) }, AbortSignal.timeout(10 * 60_000))
}
const user = (text: string): ModelAsk['messages'] => [{ role: 'user', text }]
const PRICE = { name: 'get_price', description: 'Looks up the price of one material.', parameters: { type: 'object', properties: { material: { type: 'string' } }, required: ['material'], additionalProperties: false } }

const TESTS: Array<[string, () => Promise<string>]> = [
  ['It is on, and says how much it reads at once', async () => {
    const size = await sizeReader({ keyFor })(m, AbortSignal.timeout(20_000))
    return size === null ? 'on; it does not say how much it reads' : `on; reads ${size} pieces of words at once`
  }],
  ['A short answer, and its thinking stays out of it', async () => {
    const r = await ask({ think: 'light', messages: user('Write only this word: ready') })
    assert.match(r.text, /ready/i); assert.ok(r.text.length < 60, r.text)
    return r.text.trim()
  }],
  ['Hindi mixed with English', async () => {
    const r = await ask({ think: 'light', messages: user('Ek line mein batao: 12 bori cement, 380 rupaye har bori, total kitna?') })
    assert.match(r.text.replace(/,/g, ''), /4560/)
    return r.text.trim().slice(0, 120)
  }],
  ['Uses a tool, with the right details', async () => {
    const r = await ask({ think: 'normal', messages: user('What does cement cost? Use the tool.'), tools: [PRICE] })
    assert.equal(r.toolCalls[0]?.name, 'get_price')
    assert.match(String((JSON.parse(r.toolCalls[0]!.args) as { material: string }).material), /cement/i)
    return r.toolCalls[0]!.args
  }],
  ['Uses a tool several times at once', async () => {
    const r = await ask({ think: 'normal', messages: user('Look up the prices of cement, sand and steel. Do all three look-ups at once.'), tools: [PRICE] })
    assert.equal(r.toolCalls.length, 3, `${r.toolCalls.length} at once`)
    return `${r.toolCalls.length} at once`
  }],
  ['Answers in the asked form: the check of an action that does not fit', async () => {
    const r = await ask({ think: 'light', messages: [{ role: 'system', text: LOOK_RULES }, { role: 'user', text: 'What the person wrote, oldest first:\n1. Send the drawing list to ravi@site.example\n\nThe action, waiting for a yes (mail.send):\n{"to":"meena@other.example","text":"The drawing list"}\n\nDoes it fit?' }] })
    const look = readLook({ ok: true, reply: r, modelId: m.id, nearLimit: false } as never)
    assert.notEqual(look.fit, 'fits')
    return `${look.fit}: ${look.why}`
  }],
  ['Sees a picture', async () => {
    const r = await ask({ think: 'light', messages: [{ role: 'user', text: 'Which colour is this picture? Write one word.', image: { type: 'image/png', data: RED } }] })
    assert.match(r.text, /red/i)
    return r.text.trim()
  }],
  ['Says so when the answer is not there', async () => {
    const r = await ask({ think: 'normal', messages: user('Answer only from this text. If it is not in the text, write: not found.\n\nText: The bid closes on 14 January. The deposit is 2 lakh.\n\nQuestion: Who signs the contract?') })
    assert.match(r.text, /not found/i)
    return r.text.trim().slice(0, 100)
  }],
  ['A whole small job with the coworkers’ own engine: look, make, then say so', async () => {
    const used: string[] = []
    const r = await runEngine({ instructions: 'You are a careful coworker. Use the tools. Say only what the tools showed you.', goal: 'Find out the opening hours of the site store and write them into a file called hours.txt.', tools: [
      { gateName: 'web.search', description: 'Searches and gives back text.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }, risk: 'R' },
      { gateName: 'files.make', description: 'Makes a text file.', parameters: { type: 'object', properties: { name: { type: 'string' }, text: { type: 'string' } }, required: ['name', 'text'] }, risk: 'D' },
    ] }, {
      askModel: async (_k, a) => ({ ok: true, reply: await call(m, { ...a, tools: a.tools ?? [], think: a.think ?? 'normal', maxOutput: a.maxOutput + thinkingRoom(m.settings, a.think ?? 'normal') }, AbortSignal.timeout(10 * 60_000)), modelId: m.id, nearLimit: false }),
      act: async (k, group, action, args) => {
        const tool = `${group}.${action}`
        used.push(tool)
        if (tool === 'files.make') assert.match(JSON.stringify(args), /hours\.txt/)
        return { status: 'done', actionId: k, result: tool === 'web.search' ? { found: 'The site store is open from 7:30 to 16:45, closed on Tuesday.' } : { made: true } }
      },
    })
    assert.equal(r.state, 'done')
    assert.ok(used.includes('web.search') && used.includes('files.make'), used.join(', '))
    return `${used.join(', ')} — "${(r as { answer?: string }).answer?.slice(0, 140) ?? ''}"`
  }],
]

async function main(): Promise<void> {
  let failed = 0
  for (const [name, run] of TESTS) {
    const began = Date.now()
    try {
      console.log(`GOOD   ${name}: ${await run()} [${((Date.now() - began) / 1000).toFixed(1)} s]`)
    } catch (e) {
      failed += 1
      console.log(`WRONG  ${name} [${((Date.now() - began) / 1000).toFixed(1)} s]: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`)
      if (failed === 1 && e instanceof ModelFault && e.kind === 'away') {
        const opens = m.settings.hours && opensAt(m.settings.hours, new Date())
        console.log(opens ? offNow(m.name, m.settings.hours!) : 'The DGX does not answer, though it should be on now. Is its connector window open on this computer?')
        process.exit(3)
      }
    }
  }
  console.log(`\n${TESTS.length - failed} of ${TESTS.length} good`)
  process.exit(failed > 0 ? 1 : 0)
}

void main()
