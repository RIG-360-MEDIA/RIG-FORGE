/** Tries one connection for the admin: the reading action they chose, once, through the gate. */
import type { CheckRow, ToolTested } from './checks'
import type { CoworkerDb } from './db'
import type { Gate } from './gate'
import { noHidden } from './letters'
import { SOCIAL_TEST, type Plugins } from './plugins'
import { cutText } from './record'
import { issueTicket, type TicketKeys, type TicketSubject } from './ticket'
import { CHECK_TOOL } from './tools-check'
import { isRecord } from './words'

const LINES = 5
const LINE_CHARS = 600
/** Enough to see that it is the right answer. The page shows it as plain text. */
const firstLines = (text: string): string => cutText(noHidden(text).split(/\r?\n/).filter((l) => l.trim() !== '').slice(0, LINES).join('\n'), LINE_CHARS)

export function toolTest(o: { db: CoworkerDb; gate: Gate; keys: TicketKeys; plugins: Plugins; now?: () => number }) {
  const now = o.now ?? Date.now
  return async (c: CheckRow, who: TicketSubject): Promise<ToolTested> => {
    const p = await o.plugins.forCheck(c.organizationId, c.target)
    const no = async (why: string, more: Partial<ToolTested> = {}): Promise<ToolTested> => { if (p) await o.plugins.went(p, why, true); return { ok: false, why, said: null, lines: null, ms: 0, ...more } }
    if (!p) return no('no-such-tool')
    const test = p.test ?? (p.kind === 'social' ? SOCIAL_TEST : null)
    if (!test) return no('no-test')
    // The test has a tool of its own, so the switch for the real one is looked at here.
    const off = await o.db.tx((q) => q(`SELECT 1 AS x FROM "CoworkerSwitch" WHERE "organizationId" IN ($1, '*') AND "scope" = 'tool' AND "target" = $2 LIMIT 1`, c.organizationId, p.kind === 'social' ? 'social' : 'added'))
    if (off.length > 0) return no('switched-off')
    const began = now()
    const a = await o.gate.request({ ticket: issueTicket(who, 'gate', o.keys, now()), requestKey: 'try', tool: CHECK_TOOL, action: 'try', args: { tool: { id: p.id, name: p.name }, action: test.action, details: test.details } })
    const ms = Math.max(0, now() - began)
    if (a.status === 'done') {
      await o.plugins.went(p, null, true)
      return { ok: true, why: null, said: null, lines: firstLines(isRecord(a.result) ? String(a.result.answer ?? '') : ''), ms }
    }
    return no(a.status === 'failed' || a.status === 'refused' ? a.why : 'check-failed', { said: a.status === 'failed' && a.said ? firstLines(a.said) : null, ms })
  }
}
