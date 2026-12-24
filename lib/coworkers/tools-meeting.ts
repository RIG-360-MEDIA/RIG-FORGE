/** Notes of a meeting from a text in this job (OB36). Only looks: each task that comes of it is a step of its own, with the person's yes. */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { all, list, maybe, N, T } from './gives'
import { readMeeting, type Line } from './meeting'
import { ours } from './planted'
import type { AskReader } from './reader'
import { defineAction, NotDoneError, type ToolContext, type ToolDef } from './tools'
import { isRecord } from './words'

const line = z.object({ kind: z.enum(['decision', 'action', 'question']), what: z.string(), who: z.string().nullable().default(null), by: z.string().nullable().default(null), words: z.string(), at: z.number() })
const before = z.object({ file: z.string(), from: z.number(), next: z.number().nullable(), lines: z.array(line) })
type Before = z.infer<typeof before>
const linesOf = (b: Before): Line[] => b.lines.map(({ words, ...l }) => ({ quote: words, ...l }))

export interface MeetingConfig { db: CoworkerDb; ask?: AskReader; now?: () => number; words: (ctx: ToolContext, id: string) => Promise<{ id: string; name: string; text: string }> }

export function meetingAction(cfg: MeetingConfig): ToolDef['actions'] {
  /** What the calls before this one found, when the meeting was too long for one. */
  const earlier = async (ctx: ToolContext, file: string, from: number): Promise<Line[]> => {
    if (from === 0) return []
    const rows = await cfg.db.tx((q) => q<{ result: unknown }>(`SELECT "result" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'files' AND "action" = 'meeting' AND "status" = 'done' ORDER BY "createdAt" DESC`, ctx.orgId, ctx.jobId))
    const all_ = rows.flatMap((r) => { const b = before.safeParse(isRecord(r.result) ? r.result : null); return b.success && b.data.file === file ? [b.data] : [] })
    const out: Line[] = []
    for (let at = from; at > 0;) {
      const b = all_.find((x) => x.next === at && x.from < at)
      if (!b) throw new NotDoneError('begin-this-meeting-at-0')
      out.unshift(...linesOf(b))
      at = b.from
    }
    return out
  }
  const shown = ({ quote, ...l }: Line): object => ({ ...l, words: quote })
  return {
    meeting: defineAction({
      returns: all({ file: T, from: N, lines: list({ kind: T, what: T, who: maybe(T), by: maybe(T), words: T, at: N }), changed: list({ what: T, why: T }), next: maybe(N), then: T }),
      asksModel: true, risk: 'R', describe: 'Take decisions, actions and open questions out of what was said in a meeting, each with the exact words. An empty who or by was not said.',
      args: z.strictObject({ file: z.string().max(60).describe('A file with what was said, such as f1'), from: z.number().int().min(0).describe('0, and for a long meeting the `next` of the last call') }),
      summary: (a) => `Read what was said in the meeting${a.from > 0 ? ', next part' : ''}`,
      run: async (a, ctx) => {
        if (!cfg.ask) throw new NotDoneError('no-model-chosen')
        const f = await cfg.words(ctx, a.file)
        if (f.text.trim() === '') throw new NotDoneError('no-words-in-this-file')
        if (a.from >= f.text.length) throw new NotDoneError('past-the-end')
        const m = await readMeeting({ ask: cfg.ask, ctx, text: f.text, from: a.from, earlier: await earlier(ctx, f.id, a.from), ...(cfg.now ? { now: cfg.now } : {}) })
        const then = m.next !== null ? `The meeting goes on. Call this again with from: ${m.next}. Only the last call joins everything.` : [
          'Leave an owner or date empty where it is empty here, and ask the person.',
          m.lines.some((l) => l.doubt) ? ours('Read the words of a line with `doubt` before you use it.') : '',
          m.joined ? '' : ours('The parts were not joined: look yourself for lines that say the same, and let the later one count.'),
          m.meaningChecked ? '' : 'Only the words were checked, not whether they mean the same.',
          'Then offer to make tasks of the actions: tasks.create, one call for each, only those the person wants.',
        ].filter(Boolean).join(' ')
        return {
          result: { file: f.id, from: a.from, lines: m.lines.map(shown), changed: m.dropped, next: m.next, then },
          label: 'private', outsideText: true, cover: { opened: [{ id: f.id, name: f.name, span: { from: m.read.from, to: m.read.to, of: f.text.length } }] },
        }
      },
    }),
  }
}
