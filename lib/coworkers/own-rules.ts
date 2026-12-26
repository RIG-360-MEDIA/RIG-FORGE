/**
 * A person's own rules: "always ask me before …". Picked on a form from things and places, never read from free words. They
 * only add questions, so nobody has to agree to them, and ending one only brings back what the firm's rules say.
 */
import { randomUUID } from 'node:crypto'

import { pathsIn, placeFits, plainPath, type RulePlace } from './asks-first'
import type { CoworkerDb, Query } from './db'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { LAST, tryOnLast } from './rule-trial'
import { mayWorkOn, projectsOf } from './start'

/** What can be picked. Only things that may go on without a question: sending and deleting always ask anyway. */
export const THINGS: Readonly<Record<string, { name: string; acts: readonly string[]; /** Happens in folders on the PC. */ folder?: true }>> = {
  'pc-move': { name: 'Moving or renaming files on my PC', acts: ['pc.move'], folder: true },
  'pc-save': { name: 'Saving or copying files onto my PC', acts: ['pc.save', 'pc.copy', 'pc.folder', 'pc.replace'], folder: true },
  'pc-get': { name: 'Bringing in a file from my PC', acts: ['pc.get'], folder: true },
  'pc-look': { name: 'Looking through folders on my PC', acts: ['pc.list', 'pc.search'], folder: true },
  apps: { name: 'Working in a program on my PC', acts: ['apps.open', 'apps.type', 'apps.fill', 'apps.write', 'apps.scroll', 'apps.click', 'apps.see'] },
  chrome: { name: 'Reading a page in my own Chrome', acts: ['page.read', 'forms.look'] },
  mail: { name: 'Looking in my mail', acts: ['mail.search', 'mail.read', 'mail.thread', 'mail.file', 'mail.sort', 'mail.ask', 'mailbox.drafts', 'day.brief'] },
  'mail-change': { name: 'Changing drafts and labels in my mail', acts: ['mailbox.draft', 'mailbox.label', 'mailbox.archive'] },
  'mail-wait': { name: 'Waiting for emails', acts: ['mailwatch.answer', 'mailwatch.start', 'mailwatch.stop'] },
  chats: { name: 'Reading my Forge chats', acts: ['chats.list', 'chats.read'] },
  calendar: { name: 'Changing my calendar', acts: ['calendar.add'] },
  drive: { name: 'Making something in Google Drive', acts: ['drive.folder', 'drive.doc'] },
  'drive-look': { name: 'Looking in Google Drive', acts: ['drive.search', 'drive.list', 'drive.read'] },
  onedrive: { name: 'Saving or changing files in OneDrive and SharePoint', acts: ['onedrive.create', 'onedrive.update', 'onedrive.restore'] },
  'onedrive-look': { name: 'Looking in OneDrive and SharePoint', acts: ['onedrive.search', 'onedrive.list', 'onedrive.read', 'onedrive.bring', 'onedrive.versions'] },
  'autodesk-look': { name: 'Looking in Autodesk', acts: ['autodesk.projects', 'autodesk.files', 'autodesk.versions', 'autodesk.issues', 'autodesk.issue'] },
  'autodesk-get': { name: 'Bringing in a file from Autodesk', acts: ['autodesk.download'] },
  projects: { name: 'Changing a project', acts: ['projects.create', 'projects.update', 'projects.add-member'] },
  tasks: { name: 'Creating or changing tasks', acts: ['tasks.create', 'tasks.status'] },
  tickets: { name: 'Creating tickets', acts: ['tickets.create'] },
  proposals: { name: 'Creating or changing proposals', acts: ['proposals.create', 'proposals.edit', 'proposals.mark-sent'] },
  money: { name: 'Looking at fees and payments', acts: ['payments.view', 'proposals.list', 'proposals.read'] },
  memory: { name: 'Remembering something for later jobs', acts: ['memory.save'] },
  repeating: { name: 'Starting, changing or pausing a repeating job', acts: ['schedules.create', 'schedules.change', 'schedules.pause', 'schedules.end'] },
  added: { name: 'Using a tool my company added', acts: ['added.read', 'added.change'] },
}
const MOST_RULES = 50

export interface OwnRuleAsk { thing: string; place: RulePlace | null }
export interface OwnRuleView { id: string; thing: string; name: string; place: { kind: RulePlace['kind']; name: string } | null; since: Date }
export type OwnRuleFailure = 'not-found' | 'bad-place' | 'already-there' | 'too-many'
export interface OwnTrial { looked: number; more: number; words: string; examples: Array<{ at: Date; what: string }> }
type Checked = { ok: true; acts: readonly string[]; place: RulePlace | null } | { ok: false; why: OwnRuleFailure }

async function checked(q: Query, who: Person, ask: OwnRuleAsk): Promise<Checked> {
  const thing = Object.hasOwn(THINGS, ask.thing) ? THINGS[ask.thing]! : null
  if (!thing) return { ok: false, why: 'not-found' }
  if (!ask.place) return { ok: true, acts: thing.acts, place: null }
  if (ask.place.kind === 'project') return (await mayWorkOn(q, who, ask.place.id)) ? { ok: true, acts: thing.acts, place: ask.place } : { ok: false, why: 'bad-place' }
  const folder = plainPath(ask.place.id)
  if (!thing.folder || folder === null || !/^[a-z]:(\\|$)/.test(folder)) return { ok: false, why: 'bad-place' }
  return { ok: true, acts: thing.acts, place: { kind: 'folder', id: folder } }
}

export class OwnRules {
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) {}
  private readonly now = (): Date => new Date((this.cfg.now ?? Date.now)())

  async list(who: Person): Promise<{ rules: OwnRuleView[]; things: Array<{ id: string; name: string; folder: boolean }>; folders: string[] }> {
    return this.cfg.db.tx(async (q) => {
      const rows = await q<{ id: string; thing: string; placeKind: RulePlace['kind'] | null; place: string | null; createdAt: Date }>(`SELECT * FROM "CoworkerOwnRule" WHERE "organizationId" = $1 AND "userId" = $2 AND "endedAt" IS NULL ORDER BY "createdAt", "id"`, who.orgId, who.userId)
      const names = new Map((await projectsOf(q, who)).map((p) => [p.id, p.name]))
      const used = await q<{ args: unknown }>(`SELECT a."args" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId" WHERE a."organizationId" = $1 AND j."userId" = $2 AND a."tool" = 'pc' ORDER BY a."createdAt" DESC LIMIT ${LAST}`, who.orgId, who.userId)
      // Folders their coworkers worked in lately, to pick from. The person may also name another one.
      const folders = [...new Map(used.flatMap((u) => pathsIn(u.args)).map((p) => p.replace(/[\\/][^\\/]*$/, '')).map((p) => [plainPath(p), /^[a-z]:$/i.test(p) ? `${p}\\` : p])).values()].slice(0, 20)
      return {
        rules: rows.map((r) => ({ id: r.id, thing: r.thing, name: THINGS[r.thing]?.name ?? 'Something Forge no longer offers here', place: r.placeKind && r.place !== null ? { kind: r.placeKind, name: r.placeKind === 'project' ? names.get(r.place) ?? 'A project you no longer see' : r.place } : null, since: r.createdAt })),
        things: Object.entries(THINGS).map(([id, t]) => ({ id, name: t.name, folder: t.folder === true })), folders,
      }
    })
  }

  /** What the rule would have done with this person's last steps. Nothing is stored. */
  async try(who: Person, ask: OwnRuleAsk): Promise<{ ok: true; tried: OwnTrial } | { ok: false; why: OwnRuleFailure }> {
    return this.cfg.db.tx(async (q) => {
      const c = await checked(q, who, ask)
      if (!c.ok) return c
      const t = await tryOnLast(q, who, (a) => (c.acts.includes(`${a.tool}.${a.action}`) && placeFits(c.place, a) ? { askFirst: true } : null))
      const words = t.looked === 0 ? 'Your coworkers have done nothing yet, so there is nothing to try it on.' : t.more === 0 ? `In your last ${t.looked} steps it would have asked you nothing more.` : `In your last ${t.looked} steps it would have asked you ${t.more} ${t.more === 1 ? 'time' : 'times'} more.`
      return { ok: true as const, tried: { looked: t.looked, more: t.more, words, examples: t.examples.map((a) => ({ at: a.createdAt, what: a.summary })) } }
    })
  }

  async add(who: Person, ask: OwnRuleAsk): Promise<{ ok: true; id: string } | { ok: false; why: OwnRuleFailure }> {
    return this.cfg.db.tx(async (q) => {
      await q(`SELECT pg_advisory_xact_lock(7262, hashtext($1 || '/' || $2))::text`, who.orgId, who.userId)
      const c = await checked(q, who, ask)
      if (!c.ok) return c
      const [n] = await q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerOwnRule" WHERE "organizationId" = $1 AND "userId" = $2 AND "endedAt" IS NULL`, who.orgId, who.userId)
      if ((n?.n ?? 0) >= MOST_RULES) return { ok: false as const, why: 'too-many' as const }
      const [made] = await q<{ id: string }>(
        `INSERT INTO "CoworkerOwnRule" ("id","organizationId","userId","thing","acts","placeKind","place","createdAt") VALUES ($1,$2,$3,$4,$5::text[],$6,$7,$8::timestamptz) ON CONFLICT DO NOTHING RETURNING "id"`,
        randomUUID(), who.orgId, who.userId, ask.thing, c.acts, c.place?.kind ?? null, c.place?.id ?? null, this.now().toISOString())
      if (!made) return { ok: false as const, why: 'already-there' as const }
      await appendRecord(q, { orgId: who.orgId, event: 'own-rule-made', jobId: null, actorId: who.userId, summary: `asks first: ${ask.thing}${c.place ? `, one ${c.place.kind}` : ''}` }, this.now())
      return { ok: true as const, id: made.id }
    })
  }

  async end(who: Person, id: string): Promise<{ ok: true } | { ok: false; why: 'not-found' }> {
    return this.cfg.db.tx(async (q) => {
      const [gone] = await q<{ thing: string }>(`UPDATE "CoworkerOwnRule" SET "endedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "endedAt" IS NULL RETURNING "thing"`, who.orgId, who.userId, id, this.now().toISOString())
      if (!gone) return { ok: false as const, why: 'not-found' as const }
      await appendRecord(q, { orgId: who.orgId, event: 'own-rule-ended', jobId: null, actorId: who.userId, summary: gone.thing }, this.now())
      return { ok: true as const }
    })
  }
}
