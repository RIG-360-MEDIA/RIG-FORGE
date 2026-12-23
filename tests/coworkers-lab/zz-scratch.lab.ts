import './plain-ok'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { OUTSIDE, startKit, wait } from './browser-kit'
import { startPortal } from './browser-portal'

test('scratch', { timeout: 200_000 }, async () => {
  const portal = await startPortal(OUTSIDE)
  const kit = await startKit((h) => (['tender.localhost', 'two.localhost'].includes(h) ? [OUTSIDE] : null))
  const who = { orgId: 'f', userId: 'u', jobId: randomUUID() }
  const lines: string[] = []
  const t0 = Date.now()
  const say = (s: string) => { lines.push(`${Date.now() - t0} ${s}`) }
  const run = async (what: string, args: Record<string, unknown>) => { const r = await Promise.race([kit.run(who, what, { job: who.jobId, ...args }), wait(12_000).then(() => 'HANGS' as const)]); say(`${what} -> ${typeof r === 'string' ? r : `${r.status} ${JSON.stringify(r.result).slice(0, 500)}`}`); return r }
  try {
    await run('site.open', { address: `http://tender.localhost:${portal.port}/odd/frames` })
    const b = (await kit.program.browsers.find(who))!
    await b.guard.evaluate(`(() => { const old = chrome.debugger.sendCommand.bind(chrome.debugger); globalThis.pend = new Map(); globalThis.log = []; let i = 0; chrome.debugger.sendCommand = (at, m, p) => { const k = ++i; const line = m + ' ' + JSON.stringify(at) + ' ' + JSON.stringify(p ?? {}).slice(0, 160); pend.set(k, line); return old(at, m, p).then((r) => { pend.delete(k); return r }, (e) => { pend.delete(k); log.push('ERR ' + line + ' ' + e.message); throw e }) } })()`)
    for (const mark of ['own part', 'far part']) {
      say(`== ${mark}`)
      const r = await run('site.open', { address: `http://tender.localhost:${portal.port}/odd/frames` })
      if (typeof r === 'string') break
      const p = r.result as { page: string; text: string }
      const at = p.text.slice(p.text.indexOf(mark))
      const n = Number(/\[(\d+) button\] Send part/.exec(at)![1]), field = /\[(\d+) field\] Reason/.exec(at)![1]!
      await run('site.type', { page: p.page, values: { [field]: 'x' } })
      await run('site.press', { page: p.page, n, name: 'Send part' })
      say(`pending ${await b.guard.evaluate('JSON.stringify([...pend.values()])')}`)
      say(`errors ${await b.guard.evaluate('JSON.stringify(log.splice(0))')}`)
    }
  } finally { process.stdout.write(lines.map((l) => `# ${l}\n`).join('')); await kit.close(); portal.close() }
})
