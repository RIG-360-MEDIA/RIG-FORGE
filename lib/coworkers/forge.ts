/**
 * The way from a coworker into Forge itself: projects, tasks, people, tickets, bylaws, proposals, payments and chats.
 * It calls Forge's own functions as the person who owns the job, inside that person's firm, so a coworker can never see
 * or change more than that person could on the page. The role is read fresh each time.
 */
import { isDeepStrictEqual } from 'node:util'

import type { Prisma } from '@prisma/client'

import { buildBylawsTools } from '@/lib/assistant/tools/bylaws'
import * as members from '@/lib/assistant/tools/members'
import * as projects from '@/lib/assistant/tools/projects'
import * as tasks from '@/lib/assistant/tools/tasks'
import * as tickets from '@/lib/assistant/tools/tickets'
import { mentionsForgie } from '@/lib/chat/forgie'
import * as chat from '@/lib/chat/service'
import { prisma } from '@/lib/db'
import { orgHasFeature } from '@/lib/org-features'
import { formatInr } from '@/lib/payment-types'
import { canUsePayments, loadPaymentsSummary } from '@/lib/payments'
import { renderProposalPdf } from '@/lib/proposal-pdf'
import { proposalFileName, type ProposalContent, type ProposalView } from '@/lib/proposal-types'
import * as proposals from '@/lib/proposals'
import { runWithOrg } from '@/lib/tenant-context'

import { NotDoneError } from './tools'

export interface ForgeWho { orgId: string; userId: string; projectId: string | null }
interface Caller { userId: string; role: string; orgId: string; projectId: string | null }

/** Forge's functions say no with a plain Error, before they write. Anything else (a lost connection) stays "not sure". */
async function plainNo<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof Error && e.constructor === Error) throw new NotDoneError(e.message.slice(0, 200))
    throw e
  }
}

export function as<T>(who: ForgeWho, fn: (c: Caller) => Promise<T>): Promise<T> {
  return runWithOrg(who.orgId, async () => {
    const u = await prisma.user.findFirst({ where: { id: who.userId, isActive: true }, select: { role: true } })
    if (!u) throw new NotDoneError('no-access')
    return plainNo(() => fn({ userId: who.userId, role: u.role, orgId: who.orgId, projectId: who.projectId }))
  })
}

const no = (why: string): never => { throw new NotDoneError(why) }
/** A job tied to one project never reaches another. */
const inside = (c: Caller, projectId: string): string => (c.projectId && c.projectId !== projectId ? no('other-project') : projectId)
export interface Named { id: string; name: string }
/** The person said yes to a name, so the id must belong to that name. */
const same = (real: string | null | undefined, ref: Named): string => (real === ref.name ? ref.id : no(real ? `name-does-not-match: ${ref.name}` : `not-found: ${ref.name}`))

async function projectOf(c: Caller, ref: Named): Promise<string> {
  return same((await projects.getProject({ userId: c.userId, role: c.role }, inside(c, ref.id)))?.name, ref)
}
const personOf = async (ref: Named): Promise<string> => same((await prisma.user.findFirst({ where: { id: ref.id, isActive: true }, select: { name: true } }))?.name, ref)
const day = (s: string | null | undefined): Date | null | undefined => (s ? new Date(`${s}T00:00:00.000Z`) : s === null ? null : undefined)

type Status = 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'ARCHIVED'
export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
export interface TaskNew { project: Named; title: string; description: string; person: Named | null; due: string | null; priority: Priority }
export interface ProjectChange { name?: string; description?: string; status?: Exclude<Status, 'ARCHIVED'>; priority?: Priority; deadline?: string; lead?: Named }

export const projectsOf = {
  list: (w: ForgeWho, a: { status: Status | null }) => as(w, async (c) => (await projects.listProjects(c, { status: a.status ?? undefined, limit: 100 })).filter((p) => !c.projectId || p.id === c.projectId)),
  get: (w: ForgeWho, id: string) => as(w, async (c) => (await projects.getProject(c, inside(c, id))) ?? no('not-found')),
  health: (w: ForgeWho, id: string) => as(w, async (c) => (await projects.getProjectHealth(c, inside(c, id))) ?? no('not-found')),
  create: (w: ForgeWho, a: { name: string; description: string; lead: Named; members: Named[]; priority: Priority; deadline: string | null }) => as(w, async (c) => {
    if (c.projectId) no('other-project')
    const memberIds = await Promise.all(a.members.map(personOf))
    return projects.createProject(c, { name: a.name, description: a.description, leadId: await personOf(a.lead), memberIds, priority: a.priority, deadline: day(a.deadline) ?? undefined })
  }),
  update: (w: ForgeWho, a: { project: Named; change: ProjectChange }) => as(w, async (c) => {
    const { lead, deadline, ...rest } = a.change
    return projects.updateProject(c, { projectId: await projectOf(c, a.project), ...rest, ...(deadline ? { deadline: day(deadline) } : {}), ...(lead ? { newLeadId: await personOf(lead) } : {}) })
  }),
  addMember: (w: ForgeWho, a: { project: Named; person: Named }) => as(w, async (c) => projects.addProjectMember(c, { projectId: await projectOf(c, a.project), userId: await personOf(a.person) })),
  archive: (w: ForgeWho, a: { project: Named }) => as(w, async (c) => projects.archiveProject(c, await projectOf(c, a.project))),
}

export const tasksOf = {
  list: (w: ForgeWho, a: { project: string | null; status: 'TODO' | 'IN_PROGRESS' | 'DONE' | null; person: string | null }) => as(w, async (c) =>
    tasks.listTasks(c, { projectId: a.project ? inside(c, a.project) : c.projectId ?? undefined, status: a.status ?? undefined, assigneeId: a.person ?? undefined, limit: 100 })),
  create: (w: ForgeWho, a: TaskNew) => as(w, async (c) =>
    tasks.createTask(c, { title: a.title, description: a.description || undefined, projectId: await projectOf(c, a.project), assigneeId: a.person ? await personOf(a.person) : undefined, dueDate: day(a.due) ?? undefined, priority: a.priority })),
  setStatus: (w: ForgeWho, a: { task: Named; status: 'TODO' | 'IN_PROGRESS' | 'DONE' }) => as(w, async (c) => {
    const t = await prisma.task.findFirst({ where: { id: a.task.id, isActive: true }, select: { title: true, projectId: true } })
    if (t) inside(c, t.projectId)
    return tasks.updateTaskStatus(c, same(t?.title, a.task), a.status)
  }),
}

export const peopleOf = {
  list: (w: ForgeWho, a: { words: string | null; project: string | null }) => as(w, (c) => members.listMembers(c, { search: a.words ?? undefined, projectId: a.project ?? undefined, limit: 100 })),
}

export const ticketsOf = {
  list: (w: ForgeWho, a: { project: string | null; status: 'OPEN' | 'ACCEPTED' | 'COMPLETED' | 'CANCELLED' | null }) => as(w, (c) =>
    tickets.listTickets(c, { projectId: a.project ? inside(c, a.project) : c.projectId ?? undefined, status: a.status ?? undefined, limit: 100 } as tickets.ListTicketsArgs)),
  create: (w: ForgeWho, a: { project: Named; title: string; description: string }) => as(w, async (c) => tickets.createTicket(c, { title: a.title, description: a.description, projectId: await projectOf(c, a.project) })),
}

export const bylawsOf = {
  search: (w: ForgeWho, words: string) => as(w, async (c) => {
    const out = (await buildBylawsTools(c).bylaws_search!.execute!({ query: words, limit: 8 }, { toolCallId: 'coworker', messages: [] })) as { error?: string }
    return out.error ? no(out.error) : out
  }),
}

// ─── Proposals and payments: the same people as on the page (admins, in a firm that has them) ───

const money = (c: Caller, feature: 'proposals' | 'payments'): void => {
  if (!canUsePayments({ role: c.role as never, isExternal: false })) no('only-for-admins')
  if (!orgHasFeature(c.orgId, feature)) no('not-in-this-firm')
}
export interface Wording { subject: string; intro: string; briefTitle: string; scopeSummary: string[]; scope: Array<{ discipline: string; items: string[] }>; exclusions: string[]; closing: string }
export interface ProposalNew { client: { salutation: string; name: string; city: string }; projectType: string; location: string; disciplines: string[]; date: string | null; fees: Record<string, unknown> | null; wording: Wording }
export interface ProposalRef { id: string; refNo: string }

/** Everything except the firm's own details: bank, PAN and the standard terms stay in Forge. */
const shown = (v: ProposalView): Record<string, unknown> => {
  const { firm: _f, terms: _t, ...content } = v.content
  return { id: v.id, refNo: v.refNo, status: v.status, createdBy: v.createdByName, sentAt: v.sentAt, project: v.projectName, seen: v.updatedAt, content }
}
async function proposalRow(ref: ProposalRef) {
  const row = await proposals.findProposal(ref.id)
  return !row ? no('not-found') : row.refNo !== ref.refNo ? no(`name-does-not-match: ${ref.refNo}`) : row
}
const viewOf = async (id: string): Promise<ProposalView> => (await proposals.toViews([await prisma.proposal.findFirstOrThrow({ where: { id } })]))[0]!
async function saveProposal(row: { id: string; status: string; updatedAt: Date }, data: Prisma.ProposalUpdateManyMutationInput) {
  const done = await prisma.proposal.updateMany({ where: { id: row.id, status: row.status, updatedAt: row.updatedAt }, data })
  if (done.count === 0) no('changed-meanwhile')
  return shown(await viewOf(row.id))
}

export const proposalsOf = {
  list: (w: ForgeWho) => as(w, async (c) => {
    money(c, 'proposals')
    const rows = await prisma.proposal.findMany({ orderBy: [{ createdAt: 'desc' }], take: 200 })
    return (await proposals.toViews(rows)).map((v) => ({ id: v.id, refNo: v.refNo, status: v.status, client: v.content.client.name, city: v.content.client.city, projectType: v.content.projectType, location: v.content.location, date: v.content.date, disciplines: v.content.disciplines }))
  }),
  read: (w: ForgeWho, id: string) => as(w, async (c) => { money(c, 'proposals'); return (await proposals.findProposal(id)) ? shown(await viewOf(id)) : no('not-found') }),
  create: (w: ForgeWho, a: ProposalNew) => as(w, async (c) => {
    money(c, 'proposals')
    const input = proposals.parseDraftInput({ ...a, notes: '', fees: a.fees ?? undefined })
    if (typeof input === 'string') return no(input)
    const made = proposals.buildContent(input, { ...a.wording, draftedBy: 'Coworker' } as never)
    const content = proposals.parseContent(made, made)
    if (typeof content === 'string') return no(content)
    const id = await proposals.createWithNextSerial(c.orgId, async (tx, serial, refNo, fy) =>
      (await tx.proposal.create({ data: { fy, serial, refNo, content: content as unknown as Prisma.InputJsonValue, createdById: c.userId }, select: { id: true } })).id, input.date)
    return shown(await viewOf(id))
  }),
  edit: (w: ForgeWho, a: { proposal: ProposalRef; seen: string; change: Record<string, unknown> }) => as(w, async (c) => {
    money(c, 'proposals')
    const row = await proposalRow(a.proposal)
    if (row.status !== 'DRAFT') return no('only-a-draft')
    if (row.updatedAt.toISOString() !== a.seen) return no('changed-meanwhile')
    const was = row.content as unknown as ProposalContent
    const next = proposals.parseContent({ ...was, ...a.change }, was)
    return typeof next === 'string' ? no(next) : saveProposal(row, { content: next as unknown as Prisma.InputJsonValue })
  }),
  markSent: (w: ForgeWho, a: { proposal: ProposalRef }) => as(w, async (c) => {
    money(c, 'proposals')
    const row = await proposalRow(a.proposal)
    if (row.status !== 'DRAFT') return no('only-a-draft')
    const { data } = await proposals.loadSettings()
    return saveProposal(row, { status: 'SENT', sentAt: new Date(), content: { ...(row.content as object), firm: data.firm, terms: data.terms } as unknown as Prisma.InputJsonValue })
  }),
  pdf: (w: ForgeWho, a: { proposal: ProposalRef }) => as(w, async (c) => {
    money(c, 'proposals')
    const v = await viewOf((await proposalRow(a.proposal)).id)
    return { name: proposalFileName(v), bytes: Buffer.from(await renderProposalPdf(v, await proposals.settingsFor(v.content))) }
  }),
}

export const paymentsOf = {
  view: (w: ForgeWho, id: string) => as(w, async (c) => {
    money(c, 'payments')
    const p = await prisma.project.findFirst({ where: { id: inside(c, id), isActive: true }, select: { name: true } })
    if (!p) return no('not-found')
    const s = await loadPaymentsSummary(id)
    const t = s.totals
    return {
      project: p.name, hasPlan: s.plan !== null, warnings: s.warnings,
      totals: { fee: formatInr(t.fee), gst: formatInr(t.gst), payable: formatInr(t.payable), received: formatInr(t.received), tds: formatInr(t.tds), outstanding: formatInr(t.outstanding), notYetLinkedToAStage: formatInr(t.onAccount) },
      stages: s.phases.map((x) => ({ ...Object.fromEntries(Object.entries(x).filter(([, v]) => typeof v !== 'object')), amount: formatInr(x.amount) })),
      receipts: s.receipts.length,
    }
  }),
}

// ─── Forge chats ───

const chatName = (r: { title?: string | null; members?: unknown }): string => r.title ?? 'Chat'
async function myChats(c: Caller): Promise<Array<{ id: string; name: string; group: boolean; unread: number }>> {
  return (await chat.listConversations(c.userId)).filter((r) => !r.isForgie).map((r) => ({ id: r.id, name: chatName(r), group: r.type === 'GROUP', unread: r.unread }))
}

export const chatsOf = {
  list: (w: ForgeWho) => as(w, myChats),
  read: (w: ForgeWho, id: string) => as(w, async (c) => (await chat.listMessages(id, c.userId, { limit: 50 })).filter((m) => !m.deletedAt).map((m) => ({ from: m.sender?.name ?? 'Forge', at: m.createdAt.toISOString(), text: m.type === 'TEXT' ? m.content : `(${m.type.toLowerCase()}) ${m.fileName ?? ''}`.trim() }))),
  send: (w: ForgeWho, a: { to: { kind: 'person' | 'group'; id: string; name: string }; text: string }) => as(w, async (c) => {
    // Naming the assistant in a chat makes it answer there. A coworker must not set off another AI.
    if (mentionsForgie(a.text)) no('talks-to-the-assistant')
    const id = a.to.kind === 'person' ? (await chat.getOrCreateDm(c.userId, await personOf(a.to))).id : same((await myChats(c)).find((r) => r.group && r.id === a.to.id)?.name, a.to)
    const m = await chat.sendMessage(id, c.userId, a.text)
    return { sent: true, id: m.id, to: a.to.name }
  }),
}
/** For a step whose answer got lost: what does Forge itself hold now? */
export const lookOf = {
  // Everything that tells two of them apart is compared: five people may each get a task with the same title.
  newProject: (w: ForgeWho, a: { name: string; lead: Named }, after: Date) => as(w, async () => (await prisma.project.count({ where: { name: a.name, leadId: a.lead.id, createdAt: { gte: after } } })) > 0),
  newTask: (w: ForgeWho, a: TaskNew, after: Date) => as(w, async (c) =>
    (await prisma.task.count({ where: { title: a.title, projectId: inside(c, a.project.id), assigneeId: a.person?.id ?? null, dueDate: day(a.due) ?? null, createdAt: { gte: after } } })) > 0),
  newTicket: (w: ForgeWho, a: { project: Named; title: string }, after: Date) => as(w, async (c) =>
    (await prisma.ticket.count({ where: { title: a.title, projectId: inside(c, a.project.id), raisedById: c.userId, createdAt: { gte: after } } })) > 0),
  project: (w: ForgeWho, id: string) => as(w, async (c) => prisma.project.findFirst({ where: { id: inside(c, id) }, select: { name: true, description: true, status: true, priority: true, deadline: true, leadId: true, lead: { select: { name: true } }, isActive: true, members: { select: { userId: true } } } })),
  task: (w: ForgeWho, id: string) => as(w, async () => prisma.task.findFirst({ where: { id }, select: { title: true, status: true } })),
  proposal: (w: ForgeWho, id: string) => as(w, async (c) => { money(c, 'proposals'); return prisma.proposal.findFirst({ where: { id }, select: { status: true } }) }),
  /** A change is in when making it once more would change nothing. */
  hasEdit: (w: ForgeWho, id: string, change: Record<string, unknown>) => as(w, async (c) => {
    money(c, 'proposals')
    const now = (await prisma.proposal.findFirst({ where: { id }, select: { content: true } }))?.content as unknown as ProposalContent | undefined
    if (!now) return false
    const [with_, without] = [proposals.parseContent({ ...now, ...change }, now), proposals.parseContent(now, now)]
    return typeof with_ !== 'string' && isDeepStrictEqual(JSON.parse(JSON.stringify(with_)), JSON.parse(JSON.stringify(without)))
  }),
  /** New proposals of this person since then, for a client and kind of project. */
  newProposal: (w: ForgeWho, a: { client: string; projectType: string }, after: Date) => as(w, async (c) => {
    money(c, 'proposals')
    const rows = await prisma.proposal.findMany({ where: { createdById: c.userId, createdAt: { gte: after } }, select: { content: true }, take: 50 })
    return rows.some((r) => { const x = r.content as unknown as ProposalContent; return x.client.name === a.client && x.projectType === a.projectType })
  }),
  /** Did this person send these words to that person or group since then? */
  said: (w: ForgeWho, to: { kind: 'person' | 'group'; id: string }, text: string, after: Date) => as(w, async (c) =>
    (await prisma.chatMessage.count({ where: { senderId: c.userId, content: text.trim(), createdAt: { gte: after }, ...(to.kind === 'group' ? { conversationId: to.id } : { conversation: { type: 'DIRECT', isForgie: false, members: { some: { userId: to.id } } } }) } })) > 0),
}

export type ForgeDoor = { look: typeof lookOf; projects: typeof projectsOf; tasks: typeof tasksOf; people: typeof peopleOf; tickets: typeof ticketsOf; bylaws: typeof bylawsOf; proposals: typeof proposalsOf; payments: typeof paymentsOf; chats: typeof chatsOf }
export const forgeDoor: ForgeDoor = { look: lookOf, projects: projectsOf, tasks: tasksOf, people: peopleOf, tickets: ticketsOf, bylaws: bylawsOf, proposals: proposalsOf, payments: paymentsOf, chats: chatsOf }
