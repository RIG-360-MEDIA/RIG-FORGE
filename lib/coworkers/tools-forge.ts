/**
 * Forge's own data as tools (F09, F10, T12 to T15, T19). Reading is free; every change asks. A card always shows names:
 * the tool takes the name together with the id, and refuses if they do not belong together.
 */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { keep, shortName } from './files'
import type { ForgeDoor } from './forge'
import { all, ANY, FILE, list, maybe, N, T, YES } from './gives'
import { appeared, CLOCK_SLACK_MS } from './look-back'
import { defineAction, NotDoneError, type LookContext, type ToolDef, type ToolOutcome } from './tools'

const id = z.string().min(1).max(60)
const label = z.string().min(1).max(200)
const named = (what: string) => z.strictObject({ id, name: label }).describe(`${what}: its id and exact name, as listed`)
const project = named('The project')
const person = named('The person')
const day = z.iso.date().describe('YYYY-MM-DD')
const priority = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
const taskStatus = z.enum(['TODO', 'IN_PROGRESS', 'DONE'])
const WORDS: Record<string, string> = { TODO: 'to do', IN_PROGRESS: 'in progress', DONE: 'done' }
/** Dates as text, as the page gets them. */
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null)) as unknown
/** What Forge itself says: that a change was made, or figures only an admin can write. */
const own = (result: unknown): ToolOutcome => ({ result: plain(result), label: 'private', outsideText: false })
/** Titles, names and texts that anybody in the firm can write. A colleague's words are no orders of the person either. */
const theirs = (result: unknown): ToolOutcome => ({ ...own(result), outsideText: true })

type Back = NonNullable<ToolOutcome['undo']>
const back = (tool: string, action: string, args: unknown, still: Record<string, unknown>): Back => ({ tool, action, args, still })
/** What a colleague changed since the coworker's change, in a few words, or null. `is` is how it stands now. */
function sinceThen(still: unknown, is: Record<string, unknown> | null): string | null {
  if (!is) return 'it is not there any more.'
  const other = Object.entries(still as Record<string, unknown>).filter(([k, v]) => JSON.stringify(is[k] ?? null) !== JSON.stringify(v ?? null)).map(([k]) => `${k} is now ${typeof is[k] === 'string' ? `"${WORDS[is[k]] ?? is[k].slice(0, 80)}"` : 'something else'}`)
  return other.length > 0 ? `${other.join(', ')}.` : null
}
/** The parts of a project a change can touch, as they are now. */
const projectNow = (p: Awaited<ReturnType<ForgeDoor['look']['project']>>): Record<string, unknown> | null => p && { name: p.name, description: p.description ?? '', status: p.status, priority: p.priority, deadline: dayOf(p.deadline), lead: p.leadId }
const projectLeft = (change: { lead?: { id: string } }): Record<string, unknown> => ({ ...change, ...(change.lead ? { lead: change.lead.id } : {}) })
/** Done, and how to take it back. `undo` null: Forge has no way back for this one. */
const withBack = (result: unknown, undo: Back | null): ToolOutcome => ({ ...own(result), ...(undo ? { undo } : {}) })
/** Only what the change touched, as it was. A part that was empty cannot be set back to empty here, so then there is no way back. */
function asItWas(change: Record<string, unknown>, was: Record<string, unknown>): Record<string, unknown> | null {
  const old = Object.fromEntries(Object.keys(change).map((k) => [k, was[k]]))
  return Object.values(old).some((v) => v === null || v === undefined) ? null : old
}

/** Clocks of the worker and the database differ a little. */
const from = (c: LookContext): Date => new Date(c.startedAt.getTime() - CLOCK_SLACK_MS)
const dayOf = (d: Date | null | undefined): string | null => (d ? d.toISOString().slice(0, 10) : null)

const stage = z.strictObject({ group: z.string().max(80), name: z.string().max(160), rate: z.number().min(0).describe('Rupees per sq ft') })
const fees = z.strictObject({
  stages: z.array(stage).max(60).optional(), areaSqft: z.string().max(30).optional(), landscapePerAcre: z.number().nullable().optional(), gstPercent: z.number().optional(),
  siteVisitsIncluded: z.number().nullable().optional(), extraVisitRate: z.number().nullable().optional(), outstationPerDay: z.number().nullable().optional(),
  exclusions: z.array(z.string().max(300)).max(40).optional(), offerValidMonths: z.number().optional(), engagementMonths: z.number().optional(),
}).describe('Only fees the person gave you')
const scope = z.array(z.strictObject({ discipline: z.string().max(80), items: z.array(z.string().max(400)).min(1).max(40) })).min(1).max(8)
const proposal = z.strictObject({ id, refNo: z.string().max(100) }).describe('The proposal: its id and refNo, as listed')
const client = z.strictObject({ salutation: z.string().max(30), name: z.string().min(1).max(120), city: z.string().max(80) })

export function forgeTools(f: ForgeDoor, db: CoworkerDb): ToolDef[] {
  return [
    {
      id: 'projects', name: 'Projects', about: 'projects in Forge: find, health, create, change, archive',
      actions: {
        list: defineAction({ returns: list({ id: T, name: T, status: T, priority: T, deadline: maybe(T), leadName: maybe(T), taskProgress: all({ total: N, done: N, overdue: N }) }), risk: 'R', describe: 'Projects the person can see, with task progress.', args: z.strictObject({ status: z.enum(['ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED']).nullable() }), summary: () => 'Look through projects', run: async (a, c) => theirs(await f.projects.list(c, a)) }),
        get: defineAction({ returns: all({ id: T, name: T, status: T, deadline: maybe(T), members: list({ id: T, name: T }), tasks: list({ id: T, title: T, status: T }) }), risk: 'R', describe: 'One project: team, tasks, deadline.', args: z.strictObject({ project: id }), summary: () => 'Read a project', run: async (a, c) => theirs(await f.projects.get(c, a.project)) }),
        health: defineAction({ returns: all({ name: T, score: ANY, signals: all({ openTickets: N, overdueTasks: N }) }), risk: 'R', describe: 'How a project is going: late tasks, open tickets, last activity.', args: z.strictObject({ project: id }), summary: () => 'Check how a project is going', run: async (a, c) => theirs(await f.projects.health(c, a.project)) }),
        create: defineAction({ returns: all({ id: T, name: T }), risk: 'C', describe: 'Create a project. Admins only.', args: z.strictObject({ name: z.string().min(1).max(100), description: z.string().max(500), lead: person, members: z.array(person).max(30), priority, deadline: day.nullable() }), summary: (a) => `Create the project "${a.name}", led by ${a.lead.name}`, run: async (a, c) => { const p = await f.projects.create(c, a); return withBack(p, back('projects', 'archive', { project: { id: p.id, name: p.name } }, { name: a.name, lead: a.lead.id, archived: false })) }, check: async (a, c) => appeared(await f.look.newProject(c, a, from(c)), c) }),
        update: defineAction({
          returns: all({ id: T, name: T, updatedFields: z.array(T) }),
          risk: 'C', describe: 'Change a project. Give only what changes.', args: z.strictObject({ project, change: z.strictObject({ name: z.string().min(1).max(100).optional(), description: z.string().max(500).optional(), status: z.enum(['ACTIVE', 'ON_HOLD', 'COMPLETED']).optional(), priority: priority.optional(), deadline: day.optional(), lead: person.optional() }).refine((x) => Object.keys(x).length > 0, 'nothing to change') }),
          summary: (a) => `Change ${Object.keys(a.change).join(', ')} of "${a.project.name}"`, place: (a) => a.project.id,
          run: async (a, c) => {
            const was = await f.look.project(c, a.project.id)
            const done = await f.projects.update(c, a)
            const old = was && asItWas(a.change, { name: was.name, description: was.description ?? '', status: was.status, priority: was.priority, deadline: dayOf(was.deadline), lead: was.lead && was.leadId ? { id: was.leadId, name: was.lead.name } : null })
            return withBack(done, old && back('projects', 'update', { project: { id: a.project.id, name: a.change.name ?? a.project.name }, change: old }, projectLeft(a.change)))
          },
          changedSince: async (still, a, c) => sinceThen(still, projectNow(await f.look.project(c, a.project.id))),
          check: async (a, c) => {
            const p = await f.look.project(c, a.project.id)
            const is = { name: p?.name, description: p?.description ?? '', status: p?.status, priority: p?.priority, deadline: dayOf(p?.deadline) }
            return appeared(p !== null && Object.entries(a.change).every(([k, v]) => (k === 'lead' ? p.leadId === (v as { id: string }).id : is[k as keyof typeof is] === v)), c)
          },
        }),
        'add-member': defineAction({ returns: all({ projectName: T, userName: T }), risk: 'C', describe: 'Add a person to a project.', args: z.strictObject({ project, person }), summary: (a) => `Add ${a.person.name} to "${a.project.name}"`, place: (a) => a.project.id, run: async (a, c) => own(await f.projects.addMember(c, a)), check: async (a, c) => appeared((await f.look.project(c, a.project.id))?.members.some((m) => m.userId === a.person.id) ?? false, c) }),
        archive: defineAction({ returns: all({ id: T, archived: YES }), risk: 'X', describe: 'Archive a project. Admins only.', args: z.strictObject({ project }), summary: (a) => `Archive the project "${a.project.name}"`, place: (a) => a.project.id, changedSince: async (still, a, c) => { const p = await f.look.project(c, a.project.id); return sinceThen(still, p && { name: p.name, lead: p.leadId, archived: p.status === 'ARCHIVED' || !p.isActive }) }, run: async (a, c) => own(await f.projects.archive(c, a)), check: async (a, c) => { const p = await f.look.project(c, a.project.id); return appeared(p !== null && (p.status === 'ARCHIVED' || !p.isActive), c) } }),
      },
    },
    {
      id: 'tasks', name: 'Tasks', about: 'tasks in Forge',
      actions: {
        list: defineAction({ returns: list({ id: T, title: T, status: T, priority: T, dueDate: maybe(T), projectName: T, assigneeName: maybe(T), isOverdue: YES }), risk: 'R', describe: 'Tasks, soonest first. isOverdue marks late ones. `project` and `person` are ids or null.', args: z.strictObject({ project: id.nullable(), status: taskStatus.nullable(), person: id.nullable() }), summary: () => 'Look through tasks', run: async (a, c) => theirs(await f.tasks.list(c, a)) }),
        create: defineAction({ returns: all({ id: T, title: T }), risk: 'C', describe: 'Create a task.', args: z.strictObject({ project, title: z.string().min(1).max(200), description: z.string().max(2000), person: person.nullable().describe('Who does it, or null'), due: day.nullable(), priority }), summary: (a) => `Create the task "${a.title}" in "${a.project.name}"${a.person ? ` for ${a.person.name}` : ''}`, place: (a) => a.project.id, run: async (a, c) => own(await f.tasks.create(c, a)), check: async (a, c) => appeared(await f.look.newTask(c, a, from(c)), c) }),
        status: defineAction({ returns: all({ id: T, status: T }), risk: 'C', describe: 'Mark a task as to do, in progress or done.', args: z.strictObject({ task: named('The task (name = its title)'), status: taskStatus }), summary: (a) => `Mark "${a.task.name}" as ${WORDS[a.status]}`, 
          run: async (a, c) => { const was = await f.look.task(c, a.task.id); const done = await f.tasks.setStatus(c, a); return withBack(done, was && was.status !== a.status ? back('tasks', 'status', { task: a.task, status: was.status }, { status: a.status }) : null) },
          changedSince: async (still, a, c) => { const t = await f.look.task(c, a.task.id); return sinceThen(still, t && { status: t.status }) },
          check: async (a, c) => appeared((await f.look.task(c, a.task.id))?.status === a.status, c) }),
      },
    },
    { id: 'people', name: 'People', about: 'who works in the company', actions: { list: defineAction({ returns: list({ id: T, name: T, role: T, currentStatus: ANY }), risk: 'R', describe: 'People in the firm. `project` is an id or null.', args: z.strictObject({ words: z.string().max(100).nullable().describe('Part of a name, or null'), project: id.nullable() }), summary: () => 'Look through the team', run: async (a, c) => theirs(await f.people.list(c, a)) }) } },
    {
      id: 'tickets', name: 'Tickets', about: 'requests for help in Forge',
      actions: {
        list: defineAction({ returns: list({ id: T, title: T, status: T, projectName: T, ageHours: N }), risk: 'R', describe: 'Help tickets.', args: z.strictObject({ project: id.nullable(), status: z.enum(['OPEN', 'ACCEPTED', 'COMPLETED', 'CANCELLED']).nullable() }), summary: () => 'Look through tickets', run: async (a, c) => theirs(await f.tickets.list(c, a)) }),
        create: defineAction({ returns: all({ id: T, title: T }), risk: 'C', describe: 'Ask the team for help with a ticket.', args: z.strictObject({ project, title: z.string().min(5).max(200), description: z.string().min(20).max(4000) }), summary: (a) => `Create the ticket "${a.title}" in "${a.project.name}"`, place: (a) => a.project.id, run: async (a, c) => own(await f.tickets.create(c, a)), check: async (a, c) => appeared(await f.look.newTicket(c, a, from(c)), c) }),
      },
    },
    { id: 'bylaws', name: 'Bylaws', about: 'building rules, with their source', actions: { search: defineAction({ returns: all({ matches: z.array(ANY) }), risk: 'R', describe: 'Search the firm’s bylaws and building codes. Give the full question with plot size and place.', args: z.strictObject({ question: z.string().min(3).max(500) }), summary: (a) => `Look in the bylaws: ${a.question}`, run: async (a, c) => ({ result: await f.bylaws.search(c, a.question), label: 'work', outsideText: true }) }) } },
    {
      id: 'proposals', name: 'Proposals', about: 'fee proposals',
      actions: {
        list: defineAction({ returns: list({ id: T, refNo: T, status: T, client: T, projectType: T, location: T, date: ANY }), risk: 'R', describe: 'Fee proposals, newest first. Admins only.', args: z.strictObject({}), summary: () => 'Look through proposals', run: async (_a, c) => theirs(await f.proposals.list(c)) }),
        read: defineAction({ returns: all({ id: T, refNo: T, status: T, seen: T, content: ANY }), risk: 'R', describe: 'One proposal in full.', args: z.strictObject({ proposal: id }), summary: () => 'Read a proposal', run: async (a, c) => theirs(await f.proposals.read(c, a.proposal)) }),
        create: defineAction({
          returns: all({ id: T, refNo: T, status: T, seen: T, content: ANY }),
          risk: 'C', describe: 'Save a new draft proposal in Forge. It takes the next reference number. fees null = the firm’s standard rates.',
          args: z.strictObject({ client, projectType: z.string().min(1).max(80), location: z.string().min(1).max(120), disciplines: z.array(z.enum(['Architecture', 'Structural', 'MEP and fire safety', 'Interior'])).min(1), date: day.nullable(), fees: fees.nullable(), wording: z.strictObject({ subject: z.string().min(1).max(300), intro: z.string().max(4000), briefTitle: z.string().max(160), scopeSummary: z.array(z.string().max(200)).max(10), scope, exclusions: z.array(z.string().max(300)).max(20), closing: z.string().max(800) }) }),
          summary: (a) => `Save a draft ${a.projectType} proposal for ${a.client.name}`, run: async (a, c) => own(await f.proposals.create(c, a)),
          check: async (a, c) => appeared(await f.look.newProposal(c, { client: a.client.name, projectType: a.projectType }, from(c)), c),
        }),
        edit: defineAction({
          returns: all({ id: T, refNo: T, status: T, seen: T, content: ANY }),
          risk: 'C', describe: 'Change a draft proposal. Give only the parts that change, each part in full. `seen` comes from proposals.read.',
          args: z.strictObject({ proposal, seen: z.string().max(40), change: z.strictObject({ client: client.optional(), subject: z.string().min(1).max(300).optional(), intro: z.string().max(4000).optional(), brief: z.strictObject({ title: z.string().max(160), scopeSummary: z.array(z.string().max(200)).max(10) }).optional(), scope: scope.optional(), closing: z.string().max(800).optional() }).refine((x) => Object.keys(x).length > 0, 'nothing to change') }),
          summary: (a) => `Change ${Object.keys(a.change).join(', ')} of proposal ${a.proposal.refNo}`, 
          run: async (a, c) => {
            const was = await f.proposals.read(c, a.proposal.id)
            const done = await f.proposals.edit(c, a)
            const old = asItWas(a.change, was.content as Record<string, unknown>)
            return withBack(done, old && back('proposals', 'edit', { proposal: a.proposal, seen: done.seen, change: old }, { seen: done.seen }))
          },
          changedSince: async (still, a, c) => ((await f.proposals.read(c, a.proposal.id)).seen === (still as { seen: string }).seen ? null : 'somebody edited it.'),
          check: async (a, c) => appeared(await f.look.hasEdit(c, a.proposal.id, a.change), c),
        }),
        'mark-sent': defineAction({ returns: all({ id: T, refNo: T, status: T, seen: T, content: ANY }), risk: 'C', describe: 'Mark a proposal as sent, after it was sent. This does not send it.', args: z.strictObject({ proposal }), summary: (a) => `Mark proposal ${a.proposal.refNo} as sent`, run: async (a, c) => own(await f.proposals.markSent(c, a)), check: async (a, c) => appeared((await f.look.proposal(c, a.proposal.id))?.status === 'SENT', c) }),
        pdf: defineAction({
          returns: FILE,
          risk: 'D', describe: 'Make the PDF of a proposal as a file in this job.', args: z.strictObject({ proposal }), summary: (a) => `Make the PDF of ${a.proposal.refNo}`,
          run: async (a, c) => {
            const p = await f.proposals.pdf(c, a)
            const k = await keep(db, c, 'coworker', p.name, p.bytes)
            if (!k.ok) throw new NotDoneError(k.why)
            return own({ file: shortName(k.file), name: k.file.name, bytes: k.file.size })
          },
        }),
      },
    },
    { id: 'payments', name: 'Payments', about: 'payments of a project', actions: { view: defineAction({ returns: all({ project: T, totals: all({ fee: T, payable: T, received: T, outstanding: T }), stages: list({ amount: T }) }), risk: 'R', describe: 'Fee, stages, received and still due for a project. Admins only. Nothing here moves money.', args: z.strictObject({ project: id }), summary: () => 'Look at what is paid and due', run: async (a, c) => own(await f.payments.view(c, a.project)) }) } },
    {
      id: 'chats', name: 'Forge messages', about: 'messages inside Forge',
      actions: {
        list: defineAction({ returns: list({ id: T, name: T, group: YES, unread: N }), risk: 'R', describe: 'The person’s chats in Forge.', args: z.strictObject({}), summary: () => 'Look through your chats', run: async (_a, c) => theirs(await f.chats.list(c)) }),
        read: defineAction({ returns: list({ from: T, at: T, text: T }), risk: 'R', describe: 'The last 50 messages of one chat.', args: z.strictObject({ chat: id }), summary: () => 'Read a chat', run: async (a, c) => ({ result: await f.chats.read(c, a.chat), label: 'private', outsideText: true }) }),
        send: defineAction({ returns: all({ sent: YES, to: T }), risk: 'S', once: true, describe: 'Send a message in Forge, as the person.', args: z.strictObject({ to: z.strictObject({ kind: z.enum(['person', 'group']), id, name: label }), text: z.string().min(1).max(5000) }), toWhom: (a) => [a.to.id], summary: (a) => `Send a Forge message to ${a.to.name}`, run: async (a, c) => { const m = await f.chats.send(c, a); return { ...own(m), proof: `Forge holds it as message ${m.id}` } }, check: async (a, c) => appeared(await f.look.said(c, a.to, a.text, from(c)), c) }),
      },
    },
  ]
}
