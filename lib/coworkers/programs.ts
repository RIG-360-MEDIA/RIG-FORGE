/**
 * Which Windows programs coworkers may use, besides Word, Excel and PowerPoint. An admin adds one with its place on the
 * disk and the name in its signature; then each person ticks it on their own PC. The PC runs a command only when the
 * worker signed this list into it, so the web app alone cannot open a program to anyone. The rules that count stand in
 * coworkers/windows (Guard.cs, Signed.cs); the ones here say early, and in words, what the PC would refuse.
 */
import { hasHidden } from './added-text'
import type { CoworkerDb, Query } from './db'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { isAdmin } from './staff'

/** As it is told to the PC. */
export interface FirmProgram { id: string; name: string; path: string; signer: string; drawn: boolean }
export interface ProgramView extends FirmProgram { by: string; at: Date }
export type ProgramFailure = 'not-allowed' | 'not-found' | 'empty' | 'hidden-letters' | 'no-program-path' | 'not-in-program-files' | 'never-a-program' | 'known-already' | 'too-many-programs'

const MOST = 30
const KNOWN = ['word', 'excel', 'powerpoint']
/** Browsers, consoles, settings, remote control and password managers. The PC has the longer list, and looks inside the file too. */
const NEVER = /^(?:chrome|msedge|firefox|brave|opera|vivaldi|iexplore|cmd|powershell(?:_ise)?|pwsh|windowsterminal|wt|conhost|bash|wsl|mintty|pythonw?|node|[wc]script|mshta|explorer|control|systemsettings|mmc|regedit|reg|taskmgr|rundll32|regsvr32|msiexec|mstsc|anydesk|teamviewer|rustdesk|vncviewer|quickassist|putty|winscp|1password|bitwarden|keepass(?:xc)?|lastpass|dashlane|code|devenv|forgehelper)$/i

const listOf = (q: Query, orgId: string): Promise<FirmProgram[]> =>
  q<FirmProgram>(`SELECT "id","name","path","signer","drawn" FROM "CoworkerProgram" WHERE "organizationId" = $1 ORDER BY "id"`, orgId)
export { listOf as programsOf }

/** "C:\Program Files\Autodesk\AutoCAD 2027\acad.exe", also when it was copied with quotation marks around it. */
export function programPath(typed: string): { ok: true; path: string } | { ok: false; why: ProgramFailure } {
  const path = typed.trim().replace(/^"(.*)"$/, '$1').replace(/\//g, '\\')
  const parts = path.split('\\')
  if (path.length > 240 || !/^[A-Za-z]:\\/.test(path) || !/\.exe$/i.test(path) || /[<>"|?*:]/.test(path.slice(2)) || parts.some((p) => p === '' || /^\.+$/.test(p) || /[. ]$/.test(p))) return { ok: false, why: 'no-program-path' }
  if (!/^Program Files(?: \(x86\))?$/i.test(parts[1] ?? '') || parts.length < 3) return { ok: false, why: 'not-in-program-files' }
  return NEVER.test(parts.at(-1)!.slice(0, -4)) ? { ok: false, why: 'never-a-program' } : { ok: true, path }
}

const idFrom = (name: string, taken: ReadonlySet<string>): string => {
  const base = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36).replace(/-+$/, '') || 'program'
  for (let n = 1; ; n++) { const id = n === 1 ? base : `${base}-${n}`; if (!taken.has(id)) return id }
}

export class Programs {
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) {}
  private readonly now = (): Date => new Date((this.cfg.now ?? Date.now)())

  /** Everyone may read it: the same list stands on their PC. */
  async list(who: Person): Promise<{ programs: ProgramView[]; isAdmin: boolean }> {
    return this.cfg.db.tx(async (q) => ({
      isAdmin: await isAdmin(q, who),
      programs: (await q<FirmProgram & { byName: string | null; createdAt: Date }>(
        `SELECT p.*, (SELECT u."name" FROM "User" u WHERE u."id" = p."byUserId" AND u."organizationId" = $1) AS "byName" FROM "CoworkerProgram" p WHERE p."organizationId" = $1 ORDER BY lower(p."name"), p."id"`, who.orgId))
        .map((p) => ({ id: p.id, name: p.name, path: p.path, signer: p.signer, drawn: p.drawn, by: p.byName ?? 'Someone who left', at: p.createdAt })),
    }))
  }

  async add(who: Person, p: { name: string; path: string; signer: string; drawn: boolean }): Promise<{ ok: true; id: string } | { ok: false; why: ProgramFailure }> {
    const [name, signer] = [p.name.trim(), p.signer.trim()]
    if (name === '' || signer === '') return { ok: false, why: 'empty' }
    if ([name, signer, p.path].some(hasHidden)) return { ok: false, why: 'hidden-letters' }
    const at = programPath(p.path)
    if (!at.ok) return at
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return { ok: false as const, why: 'not-allowed' as const }
      await q(`SELECT pg_advisory_xact_lock(hashtextextended($1, 80))::text AS x`, who.orgId)
      const have = await listOf(q, who.orgId)
      if (have.some((x) => x.path.toLowerCase() === at.path.toLowerCase())) return { ok: false as const, why: 'known-already' as const }
      if (have.length >= MOST) return { ok: false as const, why: 'too-many-programs' as const }
      const id = idFrom(name, new Set([...KNOWN, ...have.map((x) => x.id)]))
      await q(`INSERT INTO "CoworkerProgram" ("organizationId","id","name","path","signer","drawn","byUserId","createdAt") VALUES ($1,$2,$3,$4,$5,$6::boolean,$7,$8::timestamptz)`,
        who.orgId, id, name, at.path, signer, p.drawn, who.userId, this.now().toISOString())
      await appendRecord(q, { orgId: who.orgId, event: 'program-allowed', actorId: who.userId, summary: `${name} (${at.path}), signed by ${signer}${p.drawn ? ', may be pressed at places in its picture' : ''}` }, this.now())
      return { ok: true as const, id }
    })
  }

  /** Counts from the next command on: the list goes with each one. */
  async remove(who: Person, id: string): Promise<{ ok: true } | { ok: false; why: ProgramFailure }> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return { ok: false as const, why: 'not-allowed' as const }
      const [gone] = await q<{ name: string }>(`DELETE FROM "CoworkerProgram" WHERE "organizationId" = $1 AND "id" = $2 RETURNING "name"`, who.orgId, id)
      if (!gone) return { ok: false as const, why: 'not-found' as const }
      await appendRecord(q, { orgId: who.orgId, event: 'program-taken-away', actorId: who.userId, summary: gone.name }, this.now())
      return { ok: true as const }
    })
  }
}
