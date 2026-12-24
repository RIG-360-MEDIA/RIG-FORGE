/** The email tools on the pretend Gmail, without a database: for tests of one tool at a time. */
import type { CoworkerDb } from '../../../lib/coworkers/db'
import type { GoogleDoor } from '../../../lib/coworkers/google'
import type { AskReader } from '../../../lib/coworkers/reader'
import { ToolRegistry, type LookContext, type LookedBack, type ToolContext, type ToolOutcome } from '../../../lib/coworkers/tools'
import { googleTools } from '../../../lib/coworkers/tools-google'
import { PretendGmail } from './gmail'

export const FILE = { id: 'f1', no: 1, name: 'plan.pdf', type: 'pdf', sha256: '', bytes: Buffer.from('%PDF-1.4 plan'), text: null, notes: [] }
/** One job that holds one file. */
export const oneFile = { tx: async (fn: (q: unknown) => unknown) => fn(async (sql: string, ...p: unknown[]) => (/WITH RECURSIVE/.test(sql) ? [{ id: p[1] }] : p[2] === 'f1' ? [FILE] : [])) } as unknown as CoworkerDb

export interface Bench {
  gmail: PretendGmail
  run: (what: string, args: unknown, over?: Partial<ToolContext>) => Promise<ToolOutcome & { result: Record<string, unknown> }>
  check: (what: string, args: unknown, over?: Partial<LookContext>) => Promise<LookedBack>
  ok: (what: string, args: unknown) => boolean
  has: (what: string) => boolean
  door: GoogleDoor
}
export async function bench(o: { whole?: boolean; more?: Partial<GoogleDoor>; ask?: AskReader } = {}): Promise<Bench> {
  const gmail = new PretendGmail()
  const door = { mail: await gmail.door(o.whole ?? true), ...o.more } as unknown as GoogleDoor
  const reg = new ToolRegistry(googleTools(door, oneFile, o.ask))
  const ctx = { orgId: 'o', userId: 'u', projectId: null, coworkerId: 'w08', jobId: 'j', actionId: 'a-1', idempotencyKey: 'k', signal: new AbortController().signal } as ToolContext
  const find = (what: string) => { const d = reg.find(...(what.split('.') as [string, string])); if (!d) throw new Error(`no ${what}`); return d }
  return {
    gmail, door, has: (what) => reg.find(...(what.split('.') as [string, string])) !== null,
    ok: (what, args) => find(what).args.safeParse(args).success,
    run: async (what, args, over = {}) => {
      const d = find(what)
      const o = await d.run(d.args.parse(args), { ...ctx, ...over })
      // What it says it gives is checked here as the gate does it.
      const fits = d.returns!.safeParse(o.result)
      if (!fits.success) throw new Error(`${what} gives something else than it says: ${fits.error.message}`)
      return o as ToolOutcome & { result: Record<string, unknown> }
    },
    check: (what, args, over = {}) => { const d = find(what); return d.check!(d.args.parse(args), { ...ctx, startedAt: new Date(gmail.now), last: false, ...over }) },
  }
}
