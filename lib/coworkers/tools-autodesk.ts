/**
 * Project files in Autodesk Construction Cloud, with the person's own sign-in: look at projects, folders, files, versions
 * and issues, bring a file into the job, and write one comment on an issue. No upload, no change, no delete. Everything read
 * there was written by other people, so all of it is outside text.
 */
import { z } from 'zod'

import type { Autodesk, AutodeskEntry, AutodeskIssue, AutodeskProject, AutodeskVersion } from './autodesk'
import { holds } from './before-mail'
import type { CoworkerDb } from './db'
import { keep, shortName } from './files'
import { all, FILE, list, maybe, N, T, YES } from './gives'
import { appeared, inList, sameText } from './look-back'
import { done, keptAs, outside } from './tools-google-kit'
import { defineAction, NotDoneError, type CardNote, type ToolDef } from './tools'

const MOST = { projects: 60, files: 80, versions: 40, issues: 40 } as const
/** https://aps.autodesk.com/en/docs/acc/v1/reference/http/issues-comments-POST/ */
const LONGEST_COMMENT = 10_000

// The ids go into an address, so nothing that could mean another place there.
const name = z.string().min(1).max(500)
const project = z.strictObject({ hub: z.string().regex(/^[ab]\.[\w=-]{1,200}$/), id: z.string().regex(/^[ab]\.[\w=-]{1,200}$/), name }).describe('exactly as autodesk.projects gave it')
const urn = z.string().regex(/^urn:[\w.:?=~-]{1,400}$/)
const projectOfFirm = project.extend({ account: name }).describe('exactly as autodesk.projects gave it, with its `account`')
const file = z.strictObject({ id: urn, name }).describe('id and name of the file, exactly as listed')
const from = z.number().int().min(0).max(100_000).describe('0 for the first part, then `next`')
const issueId = z.string().regex(/^[\w-]{1,100}$/)
const STATUS = ['draft', 'open', 'pending', 'in_progress', 'in_review', 'completed', 'not_approved', 'in_dispute', 'closed'] as const

const has = (words: string | null, where: string): boolean => (words ?? '').toLowerCase().split(/\s+/).filter(Boolean).every((w) => where.toLowerCase().includes(w))
const named = (v: AutodeskVersion): string => v.attributes.displayName ?? v.attributes.name ?? ''
/** One part of a list. A list that was cut always says so. */
function part<X>(items: readonly X[], start: number, most: number, more: boolean): { shown: X[]; next: number | null; notes: string[] } {
  const next = start + most < items.length ? start + most : null
  return { shown: items.slice(start, start + most), next, notes: more ? ['This list was cut: there is more at Autodesk than Forge read. Look for a name or in a smaller folder.'] : [] }
}
const projectLine = (p: AutodeskProject) => ({ hub: p.hub, id: p.id, name: p.name, account: p.hubName, kind: p.kind })
const entryLine = (e: AutodeskEntry) => (e.isFolder ? { id: e.id, name: e.name, isFolder: true, holds: e.holds } : { id: e.id, name: e.name, isFolder: false, version: e.version?.attributes.versionNumber ?? null, bytes: e.version?.attributes.storageSize ?? null, changed: e.changed })
const issueLine = (i: AutodeskIssue) => ({ id: i.id, number: i.displayId ?? null, title: i.title ?? '', status: i.status, due: i.dueDate, place: i.locationDetails, comments: i.commentCount ?? 0, changed: i.updatedAt })
const WRITTEN_BY = 'Written by the Autodesk account '
const writtenBy = (account: string | null): string => `${WRITTEN_BY}${account ?? '(Autodesk did not say which one)'}.`
const LET_IN = 'Autodesk shows only projects this person is in. When one is missing, the Autodesk admin of that company must first let Forge in: Hub Admin, Custom Integrations.'

export function autodeskTools(a: Autodesk, db: CoworkerDb): ToolDef[] {
  type Asked = { orgId: string; userId: string; signal: AbortSignal }
  /** The project the person sees on the card must be exactly the one behind its id. */
  const isProject = async (c: Asked, x: z.infer<typeof project>): Promise<AutodeskProject> => {
    const p = await a.project(c, x, c.signal)
    if (!p) throw new NotDoneError('not-found')
    if (!sameText(p.name, x.name)) throw new NotDoneError('name-does-not-match')
    return p
  }
  /** The same for the company whose project it is, and for the issue. */
  const stands = async (c: Asked, x: { project: z.infer<typeof project> & { account: string }; issue: { id: string; number: number; title: string } }): Promise<AutodeskIssue> => {
    const p = await isProject(c, x.project)
    if (!sameText(p.hubName, x.project.account)) throw new NotDoneError('name-does-not-match')
    if (p.kind === 'BIM 360') throw new NotDoneError('autodesk-old-project')
    const i = await a.issue(c, x.project, x.issue.id, c.signal)
    if (i.deleted) throw new NotDoneError('not-found')
    if (i.displayId !== x.issue.number || !sameText(i.title, x.issue.title)) throw new NotDoneError('name-does-not-match')
    if (i.permittedActions && !i.permittedActions.includes('add_comment')) throw new NotDoneError('autodesk-not-allowed')
    return i
  }
  /** Nothing was sent yet, so whatever goes wrong here is a certain no. */
  const beforeSending = async <X>(p: Promise<X>): Promise<X> => { try { return await p } catch (e) { throw e instanceof NotDoneError ? e : new NotDoneError('autodesk-not-answering') } }
  /** Whoever connects another account between the card and the yes agreed to something else. */
  const sameAccount = async (c: Asked & { actionId: string }): Promise<void> => {
    const [card] = await db.tx((q) => q<{ notes: CardNote[] | null }>(`SELECT "notes" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "id" = $2`, c.orgId, c.actionId))
    const said = card?.notes?.find((n) => n.text.startsWith(WRITTEN_BY))
    if (said && said.text !== writtenBy(await a.account(c))) throw new NotDoneError('autodesk-other-account')
  }

  const projects = defineAction({
    returns: all({ projects: list({ hub: T, id: T, name: T, account: T, kind: T }), next: maybe(N) }),
    risk: 'R', describe: 'Projects the person can see in Autodesk Construction Cloud (Forma). `words`: only names with these words.', args: z.strictObject({ words: z.string().max(200).nullable(), from }), summary: (x) => (x.words ? `Look in Autodesk for the project ${x.words}` : 'Look at your Autodesk projects'),
    run: async (x, c) => {
      const r = await a.projects(c, c.signal)
      const p = part(r.items.filter((i) => has(x.words, i.name)), x.from, MOST.projects, r.more)
      return outside({ projects: p.shown.map(projectLine), next: p.next, notes: [...p.notes, ...(p.shown.length === 0 ? [LET_IN] : [])] })
    },
  })

  const files = defineAction({
    returns: all({ entries: list({ id: T, name: T, isFolder: YES }), next: maybe(N) }),
    risk: 'R', describe: 'What lies in one folder of an Autodesk project. `folder` null: the top folders. `words`: only names with these words, in this folder only.',
    args: z.strictObject({ project, folder: urn.nullable(), words: z.string().max(200).nullable(), from }), summary: (x) => `Look at files of ${x.project.name} in Autodesk`,
    run: async (x, c) => {
      const r = x.folder === null ? await a.topFolders(c, x.project, c.signal) : await a.folder(c, x.project.id, x.folder, c.signal)
      const p = part(r.items.filter((e) => has(x.words, e.name)), x.from, MOST.files, r.more)
      return { ...outside({ entries: p.shown.map(entryLine), next: p.next, notes: p.notes }), cover: { listed: p.shown.filter((e) => !e.isFolder).map((e) => ({ id: e.id, name: e.name, kind: 'file' as const })), more: p.next !== null || r.more } }
    },
  })

  const versions = defineAction({
    returns: all({ versions: list({ number: maybe(N), name: T, at: maybe(T), by: maybe(T), bytes: maybe(N) }), next: maybe(N) }),
    risk: 'R', describe: 'All versions of one file in Autodesk, the newest first: who put it there and when.', args: z.strictObject({ project, file, from }), summary: (x) => `Look at the versions of ${x.file.name}`,
    run: async (x, c) => {
      const r = await a.versions(c, x.project.id, x.file.id, c.signal)
      const p = part(r.items, x.from, MOST.versions, r.more)
      return outside({ versions: p.shown.map((v) => ({ number: v.attributes.versionNumber ?? null, name: named(v), at: v.attributes.createTime, by: v.attributes.createUserName, bytes: v.attributes.storageSize ?? null })), next: p.next, notes: p.notes })
    },
  })

  const issues = defineAction({
    returns: all({ issues: list({ id: T, number: maybe(N), title: T, status: maybe(T), due: maybe(T) }), total: N, next: maybe(N) }),
    risk: 'R', describe: 'Issues of an Autodesk project, the last changed first. `words` looks in number, title and description.', args: z.strictObject({ project, status: z.enum(STATUS).nullable(), words: z.string().max(200).nullable(), from }), summary: (x) => `Look at issues of ${x.project.name}`,
    run: async (x, c) => {
      const r = await a.issues(c, x.project, { status: x.status, words: x.words || null, number: null, from: x.from }, c.signal)
      const shown = r.items.slice(0, MOST.issues)
      const cut = r.items.length > shown.length || r.more
      // Deleted ones are left out of what is shown, so the place to go on is not simply how many are shown.
      const next = r.items.length > shown.length ? x.from + shown.length : r.more ? x.from + 100 : null
      return outside({ issues: shown.map(issueLine), total: r.total, next, notes: cut ? [`Only a part is shown: ${r.total} fit in all. Go on with \`next\`.`] : [] })
    },
  })

  const issue = defineAction({
    returns: all({ id: T, number: maybe(N), title: T, status: maybe(T), description: maybe(T), comments: list({ at: maybe(T), text: T }) }),
    risk: 'R', describe: 'One Autodesk issue with its description and comments, the newest comment first.', args: z.strictObject({ project, issue: issueId }), summary: (x) => `Read an issue of ${x.project.name}`,
    run: async (x, c) => {
      const i = await a.issue(c, x.project, x.issue, c.signal)
      const r = await a.comments(c, x.project, x.issue, c.signal)
      let left = Math.max(2000, (c.shown ?? 12_000) - 1500 - (i.description ?? '').length)
      const shown: Array<{ at: string | null; text: string }> = []
      for (const m of r.items) {
        if (left <= 0) break
        shown.push({ at: m.createdAt, text: (m.body ?? '').slice(0, left) })
        left -= (m.body ?? '').length + 60
      }
      const cut = r.more || shown.length < r.items.length || left < 0
      return outside({ ...issueLine(i), comments: shown, description: i.description, closed: i.closedAt, notes: cut ? ['Not all comments are shown in full: the older ones are cut.'] : [] })
    },
  })

  const download = defineAction({
    returns: FILE, risk: 'C', describe: 'Bring one file from Autodesk into this job, to read it. `version` null: the newest. PDF, Office files, pictures, text and ZIP up to 20 MB; DWG and RVT cannot be opened here.',
    args: z.strictObject({ project, file, version: z.number().int().min(1).nullable() }), summary: (x) => `Bring in ${x.file.name}${x.version === null ? '' : `, version ${x.version},`} from ${x.project.name} in Autodesk`, place: (x) => x.project.id,
    before: async (x, c) => { const stop = await holds(() => isProject(c, x.project)); return { ...(stop ? { stop } : {}), notes: [] } },
    run: async (x, c) => {
      await isProject(c, x.project)
      const every = (await a.versions(c, x.project.id, x.file.id, c.signal)).items
      const v = x.version === null ? every[0] : every.find((o) => o.attributes.versionNumber === x.version)
      if (!v) throw new NotDoneError('not-found')
      if (!every.some((o) => sameText(named(o), x.file.name) || sameText(o.attributes.name, x.file.name))) throw new NotDoneError('name-does-not-match')
      const k = await keep(db, c, 'computer', named(v) || x.file.name, await a.download(c, v, c.signal))
      if (!k.ok) throw new NotDoneError(['unknown-type', 'locked', 'other-packing'].includes(k.why) ? `not-a-kind-forge-opens: ${k.why}` : k.why)
      return { ...outside({ file: shortName(k.file), name: k.file.name, bytes: k.file.size, version: v.attributes.versionNumber ?? null }), cover: { same: [[x.file.id, shortName(k.file)]] } }
    },
    check: async (_x, c) => appeared(await db.tx(async (q) => (await q(`SELECT 1 AS x FROM "CoworkerFile" WHERE "organizationId" = $1 AND "actionId" = $2`, c.orgId, c.actionId)).length > 0), c),
  })

  const comment = defineAction({
    returns: all({ commented: YES, id: T }), risk: 'S', once: true, describe: 'Write one comment on an Autodesk issue, for everyone who can see it. Read the issue first. Always asks the person.',
    args: z.strictObject({ project: projectOfFirm, issue: z.strictObject({ id: issueId, number: z.number().int(), title: name }).describe('id, number and title, exactly as listed'), text: z.string().trim().min(1).max(LONGEST_COMMENT) }),
    summary: (x) => `Comment on issue ${x.issue.number} "${x.issue.title}" in ${x.project.name} of ${x.project.account} (Autodesk)`, place: (x) => x.project.id,
    outsideFirm: () => true, outgoing: (x) => [{ kind: 'message', value: x.text }], toWhom: (x) => [`${x.project.id}/${x.issue.id}`],
    before: async (x, c) => {
      const stop = await holds(() => a.mayComment(c), () => stands(c, x))
      return { ...(stop ? { stop } : {}), notes: [{ kind: 'info', text: writtenBy(await a.account(c).catch(() => null)) }, { kind: 'info', text: 'Everyone who can see this issue at Autodesk can read it, also people of other companies. It cannot be taken back here.' }] }
    },
    run: async (x, c) => {
      await beforeSending(sameAccount(c))
      await beforeSending(stands(c, x))
      const r = await a.comment(c, x.project, x.issue.id, x.text, c.signal)
      return { ...done({ commented: true, id: r.id }), ...keptAs('Autodesk', r.id) }
    },
    check: async (x, c) => inList((await a.comments(c, x.project, x.issue.id, c.signal)).items, 100, (m) => m.createdAt ?? '', (m) => sameText(m.body, x.text), c),
  })

  return [{ id: 'autodesk', name: 'Autodesk', about: 'Autodesk Construction Cloud: projects, folders, files, versions and issues', actions: { projects, files, versions, issues, issue, download, comment } }]
}
