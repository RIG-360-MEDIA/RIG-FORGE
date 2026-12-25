/**
 * Made-up firms, people, projects, tasks, tickets and fees, the same on every
 * run, and the counting done a second time by plain code so the app's answers
 * can be checked against it.
 */
export const NOW = new Date('2026-06-10T06:00:00Z') // a Wednesday, 11:30 in India
export const ORG = 'facts-test-a'
export const OTHER = 'facts-test-b'

export interface Person { id: string; name: string; role: 'ADMIN' | 'EMPLOYEE'; working?: boolean; external?: boolean; org?: string }
export const PEOPLE: Person[] = [
  { id: 'ft-admin', name: 'Asha Rao', role: 'ADMIN', working: true },
  { id: 'ft-ravi', name: 'Ravi Kumar', role: 'EMPLOYEE', working: true },
  { id: 'ft-meena', name: 'Meena Iyer', role: 'EMPLOYEE' },
  { id: 'ft-sunil', name: 'Sunil Das', role: 'EMPLOYEE', working: true },
  { id: 'ft-client', name: 'Client Person', role: 'EMPLOYEE', external: true },
  { id: 'ft-b-admin', name: 'Other Admin', role: 'ADMIN', org: OTHER },
]

export interface Project { id: string; name: string; status: 'ACTIVE' | 'ON_HOLD' | 'COMPLETED'; priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'; members: string[]; lead: string; site: string; org?: string }
export const PROJECTS: Project[] = [
  { id: 'ft-lv', name: 'Lake Villa', status: 'ACTIVE', priority: 'HIGH', members: ['ft-ravi', 'ft-meena', 'ft-client'], lead: 'ft-ravi', site: 'Rajpur Road, Dehradun, Uttarakhand' },
  { id: 'ft-hs', name: 'Hill School', status: 'ACTIVE', priority: 'MEDIUM', members: ['ft-meena', 'ft-sunil'], lead: 'ft-meena', site: 'Shimla' },
  { id: 'ft-rc', name: 'River Clinic', status: 'ON_HOLD', priority: 'LOW', members: ['ft-sunil'], lead: 'ft-sunil', site: 'near the river' },
  { id: 'ft-sm', name: 'Stone Museum', status: 'COMPLETED', priority: 'MEDIUM', members: ['ft-ravi', 'ft-sunil'], lead: 'ft-sunil', site: 'Jaipur, Rajasthan' },
  { id: 'ft-go', name: 'Garden Offices', status: 'ACTIVE', priority: 'CRITICAL', members: ['ft-meena'], lead: 'ft-meena', site: '' },
  // The other firm has a project of the same name; it must never be counted or named.
  { id: 'ft-b-lv', name: 'Lake Villa', status: 'ACTIVE', priority: 'HIGH', members: ['ft-b-admin'], lead: 'ft-b-admin', site: 'Secret Site', org: OTHER },
]

export interface Task { id: string; title: string; project: string; assignee: string | null; checker: string | null; status: 'TODO' | 'IN_PROGRESS' | 'DONE'; priority: Project['priority']; due: Date | null; done: Date | null; org?: string }
const days = (n: number): Date => new Date(NOW.getTime() + n * 24 * 60 * 60_000)
const DUE = [-20, -3, -1, 0, 2, 4, 9, 40, null] as const

export const TASKS: Task[] = [
  ...PROJECTS.filter((p) => !p.org).flatMap((p, at) => Array.from({ length: 17 + at * 3 }, (_, i): Task => {
    const status = (['TODO', 'IN_PROGRESS', 'DONE'] as const)[(i * 7 + at) % 3]!
    const due = DUE[(i * 5 + at) % DUE.length]!
    const staff = p.members.filter((m) => m !== 'ft-client')
    return {
      id: `${p.id}-t${i}`, title: `Task ${i + 1} of ${p.name}`, project: p.id,
      assignee: i % 6 === 5 ? null : staff[i % staff.length]!,
      checker: i % 9 === 4 ? 'ft-sunil' : null,
      status, priority: (['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const)[(i * 3 + at) % 4]!,
      due: due === null ? null : days(due),
      done: status === 'DONE' ? days(-((i % 5) * 4)) : null,
    }
  })),
  { id: 'ft-b-t1', title: 'Secret task of the other firm', project: 'ft-b-lv', assignee: 'ft-b-admin', checker: null, status: 'TODO', priority: 'HIGH', due: days(-2), done: null, org: OTHER },
]

export interface Ticket { id: string; title: string; project: string; by: string; helper: string | null; status: 'OPEN' | 'ACCEPTED' | 'COMPLETED' | 'CANCELLED'; org?: string }
export const TICKETS: Ticket[] = [
  ...Array.from({ length: 23 }, (_, i): Ticket => {
    const project = ['ft-lv', 'ft-hs', 'ft-rc', 'ft-sm', 'ft-go'][i % 5]!
    const status = (['OPEN', 'ACCEPTED', 'COMPLETED', 'CANCELLED'] as const)[(i * 3) % 4]!
    return { id: `ft-k${i}`, title: `Ticket ${i + 1} about the site`, project, by: ['ft-ravi', 'ft-meena', 'ft-sunil'][i % 3]!, helper: status === 'OPEN' ? null : ['ft-meena', 'ft-sunil'][i % 2]!, status }
  }),
  { id: 'ft-b-k1', title: 'Secret ticket', project: 'ft-b-lv', by: 'ft-b-admin', helper: null, status: 'OPEN', org: OTHER },
]

/** Fee in paise, what came in, and whether the stage is past its date. */
export const FEES = [
  { project: 'ft-lv', fee: 1_000_000_00, received: 400_000_00, pastDue: true },
  { project: 'ft-hs', fee: 250_000_00, received: 250_000_00, pastDue: false },
  { project: 'ft-go', fee: 90_000_00, received: 0, pastDue: false },
]

// ─── The second count ────────────────────────────────────────────────────────

export interface Expect {
  as: string
  ask: number
  args: { status?: string; priority?: string; late?: boolean; due?: string; done?: string; mine?: boolean; working?: boolean }
  project?: string
  person?: string
}

const IST = 330 * 60_000
const istDay = (d: Date): string => new Date(d.getTime() + IST).toISOString().slice(0, 10)
const inPeriod = (d: Date | null, period: string): boolean => {
  if (!d) return false
  const day = istDay(d)
  if (period === 'today') return day === '2026-06-10'
  if (period === 'week') return day >= '2026-06-08' && day <= '2026-06-14'
  return day.startsWith('2026-06')
}

export function counted(e: Expect): number {
  const me = PEOPLE.find((p) => p.id === `ft-${e.as}`)!
  const admin = me.role === 'ADMIN'
  const open = (id: string): boolean => admin || PROJECTS.find((p) => p.id === id)!.members.includes(me.id)
  // An employee sees themself and teammates, as the people page does.
  const sees = (id: string): boolean => admin || id === me.id || PROJECTS.some((p) => !p.org && p.members.includes(id) && p.members.includes(me.id))
  const named = e.project ? PROJECTS.find((p) => p.name === e.project && !p.org)!.id : null
  const who = e.person ? PEOPLE.find((p) => p.name.startsWith(e.person!))!.id : e.args.mine ? me.id : null
  const mine = PROJECTS.filter((p) => !p.org && open(p.id))
  const hidden = named !== null && !mine.some((p) => p.id === named)

  if (e.ask === 6) return !admin ? 0 : FEES.filter((f) => !named || f.project === named).length
  if (hidden) return 0 // a name these readers can not see is a name that does not exist
  if (e.person && !sees(who!)) return 0
  if (e.ask === 1) return mine.filter((p) => (!who || p.members.includes(who)) && (!e.args.status || p.status === e.args.status) && (!e.args.priority || p.priority === e.args.priority)).length
  if (e.ask === 2) return named ? 1 : 0
  if (e.ask === 3) {
    return TASKS.filter((t) => !t.org && (admin || open(t.project))
      && (!named || t.project === named) && (!who || t.assignee === who || t.checker === who)
      && (!e.args.status || (e.args.status === 'OPEN' ? t.status !== 'DONE' : t.status === e.args.status))
      && (!e.args.priority || t.priority === e.args.priority)
      && (!e.args.late || (t.status !== 'DONE' && t.due !== null && t.due < NOW))
      && (!e.args.due || (t.status !== 'DONE' && inPeriod(t.due, e.args.due)))
      && (!e.args.done || (t.status === 'DONE' && inPeriod(t.done, e.args.done)))).length
  }
  if (e.ask === 4) {
    return TICKETS.filter((t) => !t.org && (admin || t.by === me.id || t.helper === me.id)
      && (!named || t.project === named) && (!who || t.by === who || t.helper === who)
      && (!e.args.status || (e.args.status === 'PENDING' ? t.status === 'OPEN' || t.status === 'ACCEPTED' : t.status === e.args.status))).length
  }
  return PEOPLE.filter((p) => !p.org && !p.external && sees(p.id)
    && (e.args.working === undefined || Boolean(p.working) === e.args.working)
    && (!named || PROJECTS.find((x) => x.id === named)!.members.includes(p.id))
    && (!who || !e.person || p.id === who)).length
}
