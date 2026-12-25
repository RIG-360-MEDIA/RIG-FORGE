/**
 * Ready-made repeating jobs for architecture and tender offices. Each asks at most two things and has a default for the
 * rest; the person sees the filled form and presses Save. None of them sends anything: they look, or they prepare.
 */
import type { ScheduleInput } from './schedules'
import { NO_EXTRAS, type Extras } from './standing-set'
import type { Rule } from './when'

export interface ReadyQuestion { key: string; ask: string; example: string }
export interface ReadyJob {
  id: string; name: string; what: string; coworkerId: string; rule: Rule; extras: Partial<Extras>
  /** `{key}` stands where an answer goes. */
  goal: string
  asks: readonly ReadyQuestion[]
  /** What must be there in Forge, or it can find nothing. */
  needs: 'nothing' | 'mail' | 'admin'
}
const weekdays = (time: string): Rule => ({ every: 'week', days: [1, 2, 3, 4, 5], time })

export const READY_JOBS: readonly ReadyJob[] = [
  {
    id: 'r01', name: 'New tenders in the morning', what: 'Looks for new tenders of your kind and tells you only the new ones.', coworkerId: 'w03', rule: weekdays('08:30'), extras: { mode: 'watch' }, needs: 'nothing',
    asks: [{ key: 'pages', ask: 'On which pages?', example: 'https://tenders.example.gov.in' }, { key: 'kind', ask: 'What kind of work, and where?', example: 'consultancy for schools in Punjab' }],
    goal: 'Look for new tenders on these pages: {pages}\nOnly this kind: {kind}\nFor each new one give: name, who invites, number, last date and time, value or fee if it is given, page address. Do not guess a date: if it is not on the page, say so. Check each last date once more on the page itself before you write it.\nKeep them in my register "Tender register" with registers__put (key: the tender number; also name, who invites, last date, value, page address, applied yes or no). If it is not there yet, begin it. Tell me only those it names as new.',
  },
  {
    id: 'r02', name: 'Changes to a tender', what: 'Watches one tender for corrigenda, new dates and new papers until it closes.', coworkerId: 'w03', rule: weekdays('10:00'), extras: { mode: 'watch', doneWhen: 'the tender has closed or was cancelled' }, needs: 'nothing',
    asks: [{ key: 'tender', ask: 'Which tender?', example: 'the page address, or its name and number' }],
    goal: 'Watch this tender: {tender}\nLook for a corrigendum, a changed date, new or changed papers, and answers to questions. Say what was before and what is now, with the page address. Keep the dates you saw in your notes, so that you can compare next time.',
  },
  {
    id: 'r03', name: 'Open questions on Friday', what: 'Lists questions and tickets nobody has answered, the oldest first.', coworkerId: 'w06', rule: { every: 'week', days: [5], time: '15:00' }, extras: { mode: 'watch' }, needs: 'nothing',
    asks: [], goal: 'List the open tickets of my projects, the oldest first: what is asked, in which project, who asked, how many days it is open, who should answer. Below that, in two or three lines, say which ones hold up work. Count the open ones once more in the list before you give a number.',
  },
  {
    id: 'r04', name: 'Proposals without an answer', what: 'Shows proposals that were sent and not answered, with a friendly reminder ready to send.', coworkerId: 'w09', rule: { every: 'week', days: [1], time: '10:00' }, extras: { mode: 'prepare' }, needs: 'admin',
    asks: [{ key: 'days', ask: 'After how many days without an answer?', example: '10' }],
    goal: 'Look at the proposals that were sent and neither accepted nor declined for {days} days or more. For each: number, client, work, date sent, days since then. Write one short, friendly reminder for each, ready for me to send. Do not send anything. Leave out those your notes say I was told about in the last two weeks.',
  },
  {
    id: 'r05', name: 'Certificates and guarantees that run out', what: 'Warns 60, 30 and 7 days before a certificate, licence or bank guarantee runs out.', coworkerId: 'w06', rule: { every: 'week', days: [1], time: '09:30' }, extras: { mode: 'watch' }, needs: 'nothing',
    asks: [{ key: 'list', ask: 'Which papers, and until when are they valid?', example: 'Council registration, 31 March 2027; bank guarantee for the school project, 15 June 2027' }],
    goal: 'These papers run out:\n{list}\nWork out for each how many days are left. Tell me the ones with 60, 30 or 7 days left or fewer that your notes do not say I was told about at that step, and those that have run out. Say what must be done first to renew each one, as far as you know it, and what I must check. Do the day count with math.sum.',
  },
  {
    id: 'r06', name: 'Week report of my projects', what: 'A one-page account of where each project stands, every Friday.', coworkerId: 'w06', rule: { every: 'week', days: [5], time: '16:30' }, extras: { mode: 'prepare' }, needs: 'nothing',
    asks: [], goal: 'Write a short week report of my projects. For each: what was finished this week, what is late and by how many days, who has it, what comes next week. Begin with the two or three things I must decide. Check every number once more in the task list before you finish.',
  },
  {
    id: 'r07', name: 'Changes in building rules', what: 'Looks once a week whether an authority has put up a new notice or changed a rule.', coworkerId: 'w03', rule: { every: 'week', days: [3], time: '09:00' }, extras: { mode: 'watch' }, needs: 'nothing',
    asks: [{ key: 'pages', ask: 'Which authority or pages?', example: 'the notices page of the town planning department' }],
    goal: 'Look for new notices, circulars and changed building rules here: {pages}\nFor each new one: date, number, what changes in one or two sentences, whom it concerns, page address. Leave out what your notes already name. Quote the sentence that matters.',
  },
  {
    id: 'r08', name: 'When a question comes from a site', what: 'As soon as someone asks for help in one of your projects: looks up what is known and prepares an answer.', coworkerId: 'w06', rule: { every: 'happening' }, extras: { mode: 'prepare', onlyIf: 'question', quiet: { from: '20:00', to: '08:00' } }, needs: 'nothing',
    asks: [], goal: 'A question came in. Look up what Forge knows about it: the project, its tasks and the talk. Then write a short answer, ready for me to check, and say what you could not find out. If a drawing or a rule decides it, name which one. Do not send anything.',
  },
]
export const readyJob = (id: string): ReadyJob | null => READY_JOBS.find((r) => r.id === id) ?? null

/** The form, filled in. Missing answers are named, never guessed. */
export function fillReady(r: ReadyJob, answers: Readonly<Record<string, string>>): { goal: string; missing: string[] } & Pick<ScheduleInput, 'coworkerId' | 'rule'> & { extras: Extras } {
  const given = new Map(r.asks.map((a) => [a.key, (answers[a.key] ?? '').trim()]))
  return {
    // Put in all at once, so that braces inside an answer stay the person's words.
    goal: r.goal.replace(/\{(\w+)\}/g, (all, key: string) => given.get(key) || all), missing: r.asks.filter((a) => !given.get(a.key)).map((a) => a.key),
    coworkerId: r.coworkerId, rule: r.rule, extras: { ...NO_EXTRAS, ...r.extras },
  }
}
