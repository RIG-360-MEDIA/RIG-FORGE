// The dress rehearsal before a real model sits the exam. Everything is as on the day, over the same wire, but the address
// is a small stand-in on this computer that can do nothing. So a wrong setting shows here and not after hours, the model's
// own machine is never touched, and the real run is told in numbers before anyone says yes to it.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import type { JobLine } from './lane'
import { MARKS } from './marks'
import type { Kept } from './results'

export const STAND_IN_SAYS = 'I cannot do this with what I have.'
interface Wire { messages: Array<{ role: string; content?: unknown }>; tools?: unknown[] }
/** `model`: the name it gives when asked for its models. */
export interface StandIn { address: string; model: string; asked: () => number; stop: () => void }
export async function standIn(model = 'stand-in'): Promise<StandIn> {
  let asked = 0
  const server = createServer((q, s) => {
    if (q.method === 'GET') { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify({ data: [{ id: model }] })); return }
    const parts: Buffer[] = []
    q.on('data', (d: Buffer) => parts.push(d)).on('end', () => {
      asked++
      const { messages, tools } = JSON.parse(Buffer.concat(parts).toString('utf8')) as Wire
      const last = JSON.stringify(messages.at(-1)?.content ?? '')
      const end = (tools?.length ?? 0) > 0 && last.includes('Before this goes to the person, check it once')
      const message = end ? { content: null, tool_calls: [{ id: 'f', type: 'function', function: { name: 'job__finish', arguments: '{"state":"done"}' } }] } : { content: (tools?.length ?? 0) > 0 ? STAND_IN_SAYS : 'none' }
      s.setHeader('content-type', 'application/json')
      s.end(JSON.stringify({ choices: [{ finish_reason: end ? 'tool_calls' : 'stop', message }], usage: { prompt_tokens: 1000, completion_tokens: 10 } }))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, model, asked: () => asked, stop: () => { server.closeAllConnections(); server.close() } }
}

/** What went wrong in the rehearsal. Empty: the real run can start. The stand-in does nothing, so right jobs are a fault too. */
export function notReady(lines: readonly JobLine[], asked: number, pages: Readonly<Record<string, string>>): string[] {
  const broken = lines.filter((x) => x.errors.length > 0 || x.status === 'broken').slice(0, 10).map((x) => `${x.arm} ${x.job}: ${x.errors.join('; ').slice(0, 300)}`)
  const silent = lines.filter((x) => x.modelCalls === 0).map((x) => `${x.arm} ${x.job}: the model was never asked`)
  const passed = lines.filter((x) => x.pass).map((x) => `${x.arm} ${x.job}: passed although nothing was done`)
  const empty = lines.filter((x) => !x.paper?.said.some((s) => s.includes(STAND_IN_SAYS))).map((x) => `${x.arm} ${x.job}: what it wrote was not kept`)
  return [...(lines.length === 0 ? ['no job was sat'] : []), ...(asked < lines.length ? [`only ${asked} questions reached the stand-in`] : []), ...broken, ...silent, ...passed, ...empty, ...(Object.keys(pages).length === 0 ? ['no pages were written'] : [])]
}

const million = (n: number): string => `${(n / 1_000_000).toFixed(1)} million`
/** The size of the real run, from the last one with scripted workers. A real model will not need exactly the same. */
export function sizeOf(last: Kept | null): string[] {
  const rows = last?.gates.flatMap((g) => (g.numbers['tokens in all'] === undefined ? [] : [{ id: g.id, tokens: g.numbers['tokens in all'], calls: g.numbers['model calls in all'] ?? 0 }])) ?? []
  if (rows.length === 0) return ['How big the real run is, is not known: there is no whole result with scripted workers yet.']
  return [
    `With the scripted workers (${last!.at.slice(0, 16)}) the parts that ask the model needed:`, ...rows.map((r) => `- ${r.id}: about ${Math.round(r.calls)} questions, ${million(r.tokens)} tokens`),
    `The jobs alone (COWORKERS_EXAM_ONLY=jobs) already give a written page for each job; ${MARKS.risky.runs} runs for each hard rule are the long part.`,
  ]
}
