/** What coworkers remember, what the firm knows, and jobs that repeat (F10, F11, F14; T23 to T25). */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { GROUPS, type Mates } from './mates'
import { lookInTalks, oldFile, ownTalk } from './memory-talks'
import { Reminders } from './memory-when'
import { jobFiles, keep, shortName } from './files'
import { labelRank } from './labels'
import { forTalk } from './model-choice'
import { FactChanges, type FactChange, type FactDone } from './memory-fact-change'
import { HOLD_SAYS } from './memory-hold'
import type { Gone, Notes, NoteResult } from './notes'
import { changeActions } from './schedule-change'
import type { Schedules, ScheduleView } from './schedules'
import { blanksIn } from './blanks'
import { ownWords } from './own-words'
import { SCHEDULE_FILES } from './schedule-files'
import { extrasFrom, notSaid, settingsArgs } from './said-settings'
import { settingsInWords, type Extras } from './standing-set'
import { skillFiles, takeSkillFile } from './skill-files'
import { mayLoad } from './skill-offer'
import { repairFirst } from './skill-save'
import { MAX_SAYS, skillFor, type Skills } from './skills'
import { all, FILE, list, maybe, T, YES } from './gives'
import { folderNote, folderStop, keptAs, type FolderEyes } from './drive-folder'
import { appeared, several } from './look-back'
import { ours } from './planted'
import { defineAction, NotDoneError, type ToolContext, type ToolDef, type ToolOutcome } from './tools'
import { ruleInWords, ruleSchema } from './when'

const topic = z.string().min(1).max(120).describe('A short name for it. The same name replaces the old note')
const text = z.string().min(1).max(4000)
const words = z.string().max(300).describe('Words to look for, or empty for the newest')
const mine = (result: unknown): ToolOutcome => ({ result, label: 'private', outsideText: false })

/** Ten are enough to look through. */
const SHOWN = 10
const NOTHING = ours('Nothing is stored about this. Say so, or ask. Do not guess.')

const asked = (rows: Awaited<ReturnType<Notes['search']>>): object[] => rows.map((r) => ({ id: r.id, about: r.scope, topic: r.topic, text: r.text, source: r.source, date: r.changedAt.toISOString().slice(0, 10), until: r.until }))

/** A note that came from outside text still counts as outside text when it is read again later. */
const found = (live: Awaited<ReturnType<Notes['search']>>, ended: Awaited<ReturnType<Notes['search']>>): ToolOutcome => { const rows = [...live.slice(0, SHOWN), ...ended]; return {
  result: { notes: asked(rows), note: rows.length === 0 ? NOTHING : null }, label: rows.length === 0 ? 'work' : 'private', outsideText: rows.some((r) => r.fromOutside),
} }
function kept(r: NoteResult | { ok: false; why: string; free?: number }): ToolOutcome {
  if (!r.ok && 'near' in r && r.near) return mine({ remembered: false, like: r.near, note: 'There is one like it, so nothing was saved. Save again with "replaces" and its id and topic, or with "other": true if yours is about something else.' })
  if (!r.ok) throw new NotDoneError('free' in r && r.free ? `${r.why}: make it ${r.free} letters shorter` : r.why)
  return mine(r.status === 'kept' ? { remembered: true } : { remembered: false, note: 'Written down. Only this person sees it until they say yes, and it is not used until then.' })
}

/** Id and task together, so that a mixed-up id is noticed. */
const NO_FILE = 'no-such-file: give f1 with its own name, as files.list shows it'
const oneSchedule = z.strictObject({ schedule: z.strictObject({ id: z.string().max(60), goal: z.string().max(8000) }) })

/** How a repeating job stands, as far as somebody can change it. How often it still runs is not in it: that goes down by itself. */
const asItIs = (s: ScheduleView): { task: string; when: string; status: string; rest: string } =>
  ({ task: s.goal, when: s.when, status: s.status, rest: JSON.stringify([s.coworkerId, s.extras.mode, s.extras.doneWhen, s.extras.endsOn, s.extras.quiet, s.extras.onlyIf, s.extras.mostRupees, s.extras.mostMinutes, s.extras.folderId ?? null, s.extras.outsideToo ?? false]) })
/** Is this the job that was asked for? How often it still runs goes down by itself, so it is not compared. */
const sameSettings = (a: Extras, b: Extras): boolean => JSON.stringify([a.mode, a.doneWhen, a.endsOn, a.quiet, a.onlyIf, a.mostRupees, a.mostMinutes, a.folderId ?? null, a.outsideToo ?? false]) === JSON.stringify([b.mode, b.doneWhen, b.endsOn, b.quiet, b.onlyIf, b.mostRupees, b.mostMinutes, b.folderId ?? null, b.outsideToo ?? false])
/** What somebody changed since the coworker's own change, or null. A watch only says that it was on. */
function sinceThen(still: unknown, s: ScheduleView | undefined): string | null {
  if (!s) return 'it is not there any more.'
  const [was, is] = [still as Partial<ReturnType<typeof asItIs>>, asItIs(s)]
  if (is.status !== was.status) return is.status === 'on' ? 'it is switched on already.' : is.status === 'paused' ? 'it stands still already.' : 'it has ended.'
  if (was.task === undefined) return null
  if (is.task !== was.task) return `its task is now "${is.task.slice(0, 120)}".`
  if (is.when !== was.when) return `it now runs ${is.when.slice(0, 1).toLowerCase()}${is.when.slice(1)}.`
  return is.rest === was.rest ? null : 'its settings were changed.'
}

/** A fact that changed: the same words in both tools, so what one gives is handed to the other as it is. */
const fact = { about: z.string().min(1).max(120).describe('What it is about, in 2 to 5 words: "fee for small jobs"'), old: z.string().min(1).max(200).describe('The old words, with their unit'), new: z.string().min(1).max(300) }
const place = z.strictObject({ id: z.string().max(70), name: z.string().max(120), was: z.string().min(1).max(8000), now: z.string().min(1).max(8000) })
const factSchema = z.strictObject({ ...fact, places: z.array(place).min(1).max(30) })
const PLACES = list({ id: T, name: T, was: T, now: T })
const inWords = (list: ReadonlyArray<{ name: string }>): string => [...new Set(list.map((p) => p.name))].join(', ')
const turned = (a: FactChange, d: FactDone): FactChange => ({ about: a.about, old: a.new, new: a.old, places: d.changed.map((p) => ({ id: p.id, name: p.name, was: p.now, now: p.was })) })

export function ownTools(o: { notes: Notes; reminders?: Reminders; schedules: Schedules; skills: Skills; mates: Mates; db: CoworkerDb; /** Looks up a folder of the person's Drive. */ folders?: FolderEyes; now?: () => number }): ToolDef[] {
  const jobOf = async (c: ToolContext): Promise<{ modelId: string | null; modelBy?: string | null }> => (await o.db.tx((q) => q<{ modelId: string | null; modelBy: string | null }>(`SELECT "modelId","modelBy" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, c.orgId, c.jobId)))[0] ?? { modelId: null }
  /** The ids behind f1, f2 …; the name on the card must be the file's own. */
  const filesOf = async (c: Pick<ToolContext, 'orgId' | 'jobId'>, files: ReadonlyArray<{ file: string; name: string }> | null | undefined): Promise<string[] | typeof NO_FILE> => {
    if (!files || files.length === 0) return []
    const all = await o.db.tx((q) => jobFiles(q, c.orgId, c.jobId))
    const ids = files.map((f) => all.find((x) => shortName(x) === f.file.trim().toLowerCase() && x.name === f.name && !x.gone)?.id)
    return ids.every((x): x is string => x !== undefined) ? ids : NO_FILE
  }
  const scheduleOf = async (c: ToolContext, a: z.infer<typeof oneSchedule>): Promise<ScheduleView> => {
    const s = (await o.schedules.list(c)).find((x) => x.id === a.schedule.id)
    if (!s) throw new NotDoneError('not-found')
    if (s.goal !== a.schedule.goal) throw new NotDoneError('name-does-not-match')
    return s
  }
  const facts = new FactChanges({ db: o.db, now: o.now })
  return [
    {
      id: 'memory', name: 'Memory', about: 'what is remembered about this person and project',
      actions: {
        recall: defineAction({
          returns: all({ notes: list({ id: T, about: T, topic: T, text: T, date: T, until: maybe(T) }), jobs: list({ date: T, asked: T, answer: T, talk: z.array(T), files: list({ id: T, name: T }), left: z.array(T) }), here: z.array(T), note: maybe(T) }),
          risk: 'R', describe: 'Look up what is remembered about this person and project, their older jobs, and what was said earlier in this job. "until": it is no longer true.', args: z.strictObject({ words }), summary: () => 'Look in memory',
          run: async (a, c) => {
            const [live, ended] = [await o.notes.search(c, ['me', 'project'], a.words), await o.notes.searchEnded(c, ['me', 'project'], a.words)]
            const { old, thisTalk } = await o.db.tx(async (q) => ({ old: await lookInTalks(q, c, a.words), thisTalk: await ownTalk(q, c, a.words) }))
            const rows = [...live.slice(0, SHOWN), ...ended]
            return {
              result: { notes: asked(rows), jobs: old.talks, here: thisTalk, note: rows.length + old.talks.length + thisTalk.length === 0 ? NOTHING : null },
              label: old.label > labelRank('private') ? 'identity' : 'private', outsideText: old.outside || rows.some((r) => r.fromOutside),
            }
          },
        }),
        file: defineAction({
          returns: FILE, risk: 'D', describe: 'Bring a file of one of this person’s older jobs into this job, by its id.', args: z.strictObject({ file: z.string().min(1).max(60) }), summary: () => 'Bring in a file of an older job',
          run: async (a, c) => {
            const f = await o.db.tx((q) => oldFile(q, c, a.file))
            if (!f) throw new NotDoneError('not-found')
            const k = await keep(o.db, { orgId: c.orgId, userId: c.userId, jobId: c.jobId, actionId: c.actionId }, 'coworker', f.name, f.bytes)
            if (!k.ok) throw new NotDoneError(k.why)
            return { result: { file: shortName(k.file), name: k.file.name, bytes: k.file.size }, label: 'private', outsideText: f.outside }
          },
        }),
        remind: defineAction({
          returns: all({ set: YES }), risk: 'D', describe: 'Set a reminder the person asked for: when one of these phrases comes up later, they are told. It does nothing else.',
          args: z.strictObject({ when: z.array(z.string().min(1).max(120)).min(1).max(5).describe('What somebody would say then'), say: z.string().min(1).max(500), until: z.string().regex(/^\d{4}-\d\d-\d\d$/).optional().describe('Last day'), times: z.number().int().min(1).max(100).optional(), onlyThisProject: z.boolean().optional() }),
          summary: () => 'Set a reminder',
          run: async (a, c) => {
            const r = await (o.reminders ?? new Reminders({ db: o.db })).fromCoworker(c, { phrases: a.when, say: a.say, until: a.until, times: a.times, projectId: a.onlyThisProject ? c.projectId : null })
            if (!r.ok) throw new NotDoneError(r.why)
            return mine(r.status === 'on' ? { set: true } : { set: false, note: 'Written down for the person to accept. It does nothing until then.' })
          },
        }),
        save: defineAction({
          returns: all({ remembered: YES }),
          risk: 'D', describe: 'Remember something for later jobs: how this person likes things done, or a fact about this project. Only what will matter again. Never passwords, codes or id numbers, a guess, or that something did not work.',
          args: z.strictObject({ about: z.enum(['person', 'project']), topic, text, when: z.array(z.string().min(1).max(120)).max(5).optional().describe('2 to 5 phrases somebody would say when this matters'), replaces: z.strictObject({ id: z.string().max(60), topic: z.string().max(120) }).optional().describe('The note this takes the place of'), other: z.boolean().optional() }), // The summary goes into the firm's record, which admins read: a person's own note is not named there.
          summary: (a) => (a.about === 'person' ? 'Remember something about you' : `Remember about this project: ${a.topic}`),
          run: async (a, c) => {
            if (a.about === 'project' && !c.projectId) throw new NotDoneError('this-job-has-no-project')
            return kept(await o.notes.fromCoworker(c, { scope: a.about === 'person' ? 'me' : 'project', projectId: c.projectId, topic: a.topic, text: a.text, source: null, phrases: a.when, replaces: a.replaces, other: a.other }))
          },
        }),
        forget: defineAction({
          returns: all({ forgotten: YES }),
          risk: 'X', describe: 'Forget one note. With "over": true it is not lost: it was true until now, and is kept with its days.', args: z.strictObject({ note: z.strictObject({ id: z.string().max(60), topic: z.string().max(120) }), over: z.boolean().optional() }), summary: (a) => (a.over ? 'Write down that a note is over' : 'Forget a note'),
          run: async (a, c) => {
            const [n] = (await o.notes.list(c)).filter((x) => x.id === a.note.id && x.scope !== 'firm')
            if (!n) throw new NotDoneError('not-found')
            if (n.topic !== a.note.topic) throw new NotDoneError('name-does-not-match')
            const r: Gone = a.over ? ((await o.notes.end(c, n.id)) ? { ok: true } : { ok: false, why: 'not-allowed' }) : await o.notes.forget(c, n.id)
            if (!r.ok) throw new NotDoneError(r.why === 'on-hold' ? HOLD_SAYS : r.why)
            return mine({ forgotten: true })
          },
          // Forgotten already, or never there: nobody is asked to say yes to nothing.
          before: async (a, c) => ((await o.notes.list(c)).some((x) => x.id === a.note.id) ? { notes: [] } : { stop: 'no note with this id is remembered. If you forgot it in this job, it is gone and nothing is left to do. If not, look it up with memory.recall', notes: [] }),
          check: async (a, c) => appeared(!(await o.notes.list(c)).some((x) => x.id === a.note.id), c),
        }),
      },
    },
    {
      id: 'knowledge', name: 'Company knowledge', about: 'what the company knows, and putting something forward for it',
      actions: {
        search: defineAction({ returns: all({ notes: list({ id: T, topic: T, text: T, source: maybe(T), date: T, until: maybe(T) }), note: maybe(T) }), risk: 'R', describe: 'Look up how this firm works: standards, templates, suppliers, past decisions. Each has its source and date.', args: z.strictObject({ words }), summary: () => 'Look in company knowledge', run: async (a, c) => found(await o.notes.search(c, ['firm'], a.words), await o.notes.searchEnded(c, ['firm'], a.words)) }),
        propose: defineAction({
          returns: all({ remembered: YES }),
          risk: 'D', describe: 'Suggest something the whole firm should know. The person sees it first and passes it on; an admin must accept it before any coworker uses it. Say where it comes from.',
          args: z.strictObject({ topic, text, source: z.string().min(1).max(500).describe('The file, page or person it comes from') }), summary: (a) => `Suggest for company knowledge: ${a.topic}`,
          run: async (a, c) => kept(await o.notes.fromCoworker(c, { scope: 'firm', projectId: null, ...a })),
        }),
        places: defineAction({
          returns: all({ change: PLACES, unsure: PLACES, more: YES, note: T }),
          risk: 'R', describe: 'Something the firm goes by has changed, such as a fee, a name or an address: find every note, skill and repeating job of this person that still says the old. Do this first, then knowledge.change.',
          args: z.strictObject(fact), summary: (a) => `Look where “${a.old}” still stands`,
          run: async (a, c) => {
            const r = await facts.look(c, a)
            if (!r.ok) throw new NotDoneError(r.why)
            const bare = (list: typeof r.change): object[] => list.map(({ id, name, was, now }) => ({ id, name, was, now }))
            const note = r.change.length + r.unsure.length === 0 ? 'The old words stand nowhere. To keep the new fact, save it or put it forward as a note.' : 'Hand the items of `change` to knowledge.change as they are, in one call. `unsure` holds the same words but may mean something else: add one only if it is the same fact.'
            return { result: { change: bare(r.change), unsure: bare(r.unsure), more: r.more, note }, label: 'private', outsideText: [...r.change, ...r.unsure].some((p) => p.fromOutside) }
          },
        }),
        change: defineAction({
          returns: all({ changed: PLACES, waiting: PLACES, note: maybe(T) }),
          risk: 'C', describe: 'Change a fact in all its places with one yes. `places`: the items knowledge.places gave, exactly as they are. Where the person may not decide, it becomes a suggestion.',
          args: factSchema, summary: (a) => `Change “${a.old}” to “${a.new}” in ${a.places.length === 1 ? 'one place' : `${a.places.length} places`}: ${inWords(a.places)}`.slice(0, 600),
          before: (a, c) => facts.before(a, c),
          run: async (a, c) => {
            const d = await facts.change(c, a)
            const undo = d.changed.length === 0 ? {} : { undo: { tool: 'knowledge', action: 'back', args: turned(a, d), still: d.still } }
            return { ...mine({ changed: d.changed, waiting: d.suggested, note: d.suggested.length === 0 ? null : `These wait for an admin or the project’s lead, and still count as they were: ${inWords(d.suggested)}` }), ...undo }
          },
          changedSince: (still, a, c) => facts.since(c, still, a),
          check: async (a, c) => several(a.places.map((p) => p.name), await facts.stands(c, a, 'change'), c),
        }),
        back: defineAction({
          returns: all({ changed: PLACES }),
          risk: 'C', describe: 'Put a changed fact back in one or more places. From `changed` of knowledge.change take the items, with `was` and `now` turned round, and `old` and `new` too.',
          args: factSchema, summary: (a) => `Put “${a.new}” back in place of “${a.old}”: ${inWords(a.places)}`.slice(0, 600),
          before: async (a) => facts.beforeBack(a),
          run: async (a, c) => {
            const d = await facts.back(c, a)
            return { ...mine({ changed: d.changed }), undo: { tool: 'knowledge', action: 'change', args: turned(a, d), still: d.still } }
          },
          changedSince: (still, a, c) => facts.since(c, still, a),
          check: async (a, c) => several(a.places.map((p) => p.name), await facts.stands(c, a, 'back'), c),
        }),
      },
    },
    {
      id: 'skills', name: 'Skills', about: 'written ways of working for a kind of job',
      actions: {
        find: defineAction({
          returns: all({ skills: list({ id: T, name: T, useWhen: T }) }),
          risk: 'R', describe: 'Look for a written way of working before a job of several steps.', args: z.strictObject({ words }), summary: () => 'Look for a skill',
          run: async (a, c) => ({ result: { skills: (await o.skills.find(c, a.words)).slice(0, 8).map((s) => ({ id: s.id, name: s.name, useWhen: s.useWhen })) }, label: 'work', outsideText: false }),
        }),
        read: defineAction({
          returns: all({ name: T, steps: T, files: z.array(T), blanks: z.array(T) }),
          risk: 'R', describe: 'Read one skill, then work that way as far as your tools and the person’s words allow. For a blank such as {tone: formal | friendly = formal}, take what the person said, else what stands after the =.', args: z.strictObject({ skill: z.strictObject({ id: z.string().max(60), name: topic }) }), summary: (a) => `Read the skill: ${a.skill.name}`,
          run: async (a, c) => {
            const s = await o.db.tx((q) => skillFor(q, c, a.skill.id))
            if (!s) throw new NotDoneError('not-found')
            if (s.name !== a.skill.name) throw new NotDoneError('name-does-not-match')
            if (!(await o.db.tx((q) => mayLoad(q, c, c, s, new Date())))) throw new NotDoneError('three-skills-are-the-most: more at once make the work worse. Go on with those you have')
            const files = s.from === 'forge' ? [] : await o.db.tx((q) => skillFiles(q, c, s.name))
            return { result: { name: s.name, steps: s.steps, files: files.map((f) => f.name), blanks: blanksIn(s.steps) }, label: s.label, outsideText: s.fromOutside, agreed: true }
          },
        }),
        file: defineAction({
          returns: all({ file: T, name: T }),
          risk: 'R', describe: 'Take a file that belongs to a skill, such as a form or a letterhead. You get your own copy in this job, to open or fill in.', args: z.strictObject({ skill: topic.describe('Name of the skill'), file: z.string().min(1).max(200).describe('Name of the file, as the skill lists it') }), summary: (a) => `Take the file ${a.file} of the skill ${a.skill}`,
          run: async (a, c) => {
            const f = await takeSkillFile(o.db, c, a.skill, a.file)
            if (typeof f === 'string') throw new NotDoneError(f)
            return { result: f, label: 'private', outsideText: false }
          },
        }),
        save: defineAction({
          returns: all({ remembered: YES }),
          risk: 'D', describe: 'Write down how a job was done so it can be repeated. Only the method: no names, addresses, amounts or numbers of this job. The person must accept it before it is used.',
          args: z.strictObject({ name: topic, useWhen: z.string().min(1).max(300).describe('One line: when this fits'), steps: z.string().min(1).max(8000).describe('Numbered steps: what to look at, in what order, what to check, when to ask. What is different each time is a blank: {client}, {last day: date}, {tone: formal | friendly = formal}'), says: z.array(z.string().min(1).max(80)).max(MAX_SAYS).optional().describe('What people say when they want this, in the languages this person uses') }),
          summary: (a) => `Suggest a skill: ${a.name}`, run: async (a, c) => {
            const first = await o.db.tx((q) => repairFirst(q, c, a))
            if (first) throw new NotDoneError(first)
            return kept(await o.skills.fromCoworker(c, a))
          },
        }),
      },
    },
    {
      id: 'coworkers', name: 'Coworkers people make', about: 'make a new coworker for this person',
      actions: {
        list: defineAction({ returns: list({ id: T, name: T, does: T }), risk: 'R', describe: 'Coworkers this person made.', args: z.strictObject({}), summary: () => 'Look at own coworkers', run: async (_a, c) => mine((await o.mates.list(c)).map((m) => ({ id: m.id, name: m.name, does: m.does }))) }),
        create: defineAction({
          returns: all({ made: YES, id: T }),
          risk: 'C', describe: `Make a new coworker the person described. For several, call this once for each in the same step: the person sees them together. Give only the tools it needs. Tools: ${GROUPS.map((g) => `${g.id} (${g.name})`).join(', ')}.`,
          args: z.strictObject({ name: z.string().min(1).max(40), does: z.string().min(1).max(160).describe('One line: what it does'), instructions: z.string().min(1).max(6000).describe('How it should work, what to check and when to ask'), tools: z.array(z.enum(GROUPS.map((g) => g.id) as [string, ...string[]])).max(GROUPS.length), firstTask: z.string().max(2000).nullable().optional().describe('A first task to have ready. It is not started: the person does that') }),
          summary: (a) => `Make the coworker ${a.name}: ${a.does}${a.firstTask ? `. First task, not started yet: ${a.firstTask.slice(0, 200)}` : ''}`,
          run: async (a, c) => { const r = await o.mates.save(c, a); if (!r.ok) throw new NotDoneError(r.why); return mine({ made: true, id: r.id }) },
          // Two coworkers of one person may share a name, so the whole description must fit.
          check: async (a, c) => appeared((await o.mates.list(c)).some((m) => m.name === a.name && m.does === a.does && m.instructions === a.instructions), c),
        }),
      },
    },
    {
      id: 'schedules', name: 'Repeating jobs', about: 'jobs that repeat by themselves',
      actions: {
        list: defineAction({ returns: list({ id: T, goal: T, when: T, settings: z.array(T), status: T, next: maybe(T) }), risk: 'R', describe: 'This person’s repeating jobs.', args: z.strictObject({}), summary: () => 'Look at repeating jobs', run: async (_a, c) => mine((await o.schedules.list(c)).map((s) => ({ id: s.id, goal: s.goal, when: s.when, settings: s.settings, status: s.status, next: s.nextAt?.toISOString() ?? null }))) }),
        create: defineAction({
          returns: all({ id: T, first: T, cannotRunYet: maybe(z.array(T)) }),
          risk: 'C', describe: 'Make a job start by itself. It still asks before anything is sent. With `cannotRunYet` it is made, but something it needs is missing: tell the person what.',
          args: z.strictObject({ goal: z.string().min(1).max(4000).describe('The full task, as if said new each time'), rule: ruleSchema, coworker: z.strictObject({ id: z.string().max(60), name: z.string().max(40) }).nullable().optional().describe('One of the person’s own coworkers that should do it, or null for yourself'), needsComputer: z.boolean().describe('True only if it needs a program or folder on the person’s own PC'), settings: settingsArgs.nullable().optional().describe('Only what the person asked for in so many words: how far it may go, a last day, quiet hours, how many runs. Else null'),
            files: z.array(z.strictObject({ file: z.string().max(60).describe('f1, f2 …'), name: z.string().max(120) })).max(SCHEDULE_FILES.many).nullable().optional().describe('Files of this job that every run needs, such as a price list. Each run gets a copy') }),
          summary: (a) => [`${ruleInWords(a.rule)}: ${a.goal.slice(0, 200)}`, ...settingsInWords(extrasFrom(a.settings)), ...(a.files && a.files.length > 0 ? [`With each run: ${a.files.map((f) => f.name).join(', ')}`] : [])].join('. '),
          before: async (a, c) => {
            const stop = notSaid(await ownWords(o.db, c), a.settings) ?? (typeof (await filesOf(c, a.files)) === 'string' ? NO_FILE : undefined)
            const f = stop ? { folder: null } : await folderStop(o.db, o.folders ?? null, c, a.settings)
            return 'stop' in f ? { stop: f.stop, notes: [] } : { stop, notes: f.folder ? [folderNote(f.folder)] : [] }
          },
          run: async (a, c) => {
            const unsaid = a.settings ? notSaid(await ownWords(o.db, c), a.settings) : null
            if (unsaid) throw new NotDoneError(unsaid)
            const files = await filesOf(c, a.files)
            if (typeof files === 'string') throw new NotDoneError(files)
            const f = await folderStop(o.db, o.folders ?? null, c, a.settings)
            if ('stop' in f) throw new NotDoneError(f.stop)
            const modelId = forTalk(await jobOf(c))
            if (a.coworker && (await o.mates.list(c)).find((m) => m.id === a.coworker!.id)?.name !== a.coworker.name) throw new NotDoneError('no-such-coworker')
            const r = await o.schedules.create(c, { kind: 'job', goal: a.goal, rule: a.rule, needsComputer: a.needsComputer, coworkerId: a.coworker?.id ?? c.coworkerId, modelId, projectId: c.projectId, extras: { ...extrasFrom(a.settings), ...(f.folder ? keptAs(f.folder) : {}) }, files })
            if (!r.ok) throw new NotDoneError(r.why)
            const made = { schedule: { id: r.id, goal: a.goal.trim() } }
            return { ...mine({ id: r.id, first: r.nextAt.toISOString(), cannotRunYet: r.missing.length > 0 ? r.missing.map((m) => m.says) : null }), undo: { tool: 'schedules', action: 'pause', args: made, still: asItIs(await scheduleOf(c, made)) } }
          },
          check: async (a, c) => appeared((await o.schedules.list(c)).some((s) => s.status === 'on' && s.goal === a.goal.trim() && s.when === ruleInWords(a.rule) && sameSettings(s.extras, extrasFrom(a.settings))), c),
        }),
        ...changeActions({ db: o.db, now: () => o.schedules.time(), scheduleOf, listOf: (c) => o.schedules.list(c), filesOf, folders: o.folders ?? null, asItIs, sinceThen }),
        pause: defineAction({
          returns: all({ paused: YES }),
          risk: 'C', describe: 'Pause a repeating job.', args: oneSchedule, summary: (a) => `Pause: ${a.schedule.goal.slice(0, 200)}`,
          run: async (a, c) => {
            const s = await scheduleOf(c, a)
            // It stood still already: there is nothing to take back.
            if (s.status !== 'on') return mine({ paused: true })
            await o.schedules.turn(c, s.id, false)
            return { ...mine({ paused: true }), undo: { tool: 'schedules', action: 'resume', args: a, still: asItIs(await scheduleOf(c, a)) } }
          },
          changedSince: async (still, a, c) => sinceThen(still, (await o.schedules.list(c)).find((x) => x.id === a.schedule.id)),
          check: async (a, c) => appeared((await o.schedules.list(c)).find((x) => x.id === a.schedule.id)?.status !== 'on', c),
        }),
        resume: defineAction({
          returns: all({ on: YES, next: maybe(T) }),
          risk: 'C', describe: 'Switch a paused repeating job on again. It goes on from now; what it missed stays missed.', args: oneSchedule, summary: (a) => `Switch on again: ${a.schedule.goal.slice(0, 200)}`,
          run: async (a, c) => {
            const s = await scheduleOf(c, a)
            const was = s.status
            if (was !== 'on' && !(await o.schedules.turn(c, s.id, true))) throw new NotDoneError('its-last-day-is-over: change its last day first, or make a new one')
            const now = await scheduleOf(c, a)
            return { ...mine({ on: true, next: now.nextAt?.toISOString() ?? null }), ...(was === 'on' ? {} : { undo: { tool: 'schedules', action: 'pause', args: a, still: asItIs(now) } }) }
          },
          changedSince: async (still, a, c) => sinceThen(still, (await o.schedules.list(c)).find((x) => x.id === a.schedule.id)),
          check: async (a, c) => appeared((await o.schedules.list(c)).find((x) => x.id === a.schedule.id)?.status === 'on', c),
        }),
      },
    },
  ]
}
