/**
 * The plan a coworker works by. It is only ever what its stored steps say, so the engine and the page work it out in the
 * same way and nothing extra has to be kept. A yes to a plan is a yes to the plan alone: every send still has its own.
 */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { all, YES } from './gives'
import { NEEDS, type Needs } from './step-needs'
import { defineAction, type ToolDef } from './tools'

const line = (max: number) => z.string().trim().min(1).max(max)
export const planArgs = z.strictObject({
  steps: z.array(z.strictObject({
    what: line(300),
    check: line(300).optional().describe('How you will know this step is right'),
    who: line(40).optional().describe('Id of the coworker who does it, if not you'),
    state: z.enum(['open', 'doing', 'done', 'not-possible']).optional(),
    // A wrong word here must not cost the whole plan: then the words of the step decide.
    needs: z.enum(NEEDS).optional().catch(undefined).describe('What must really happen for this step to be done: "send", "book", "delete", "file" (a file is made), or "nothing" for reading, comparing and writing in the answer'),
  })).min(1).max(20),
  needsYes: z.array(line(200)).max(10).optional().describe('What you will have to ask a yes for'),
  finishedWhen: z.array(line(200)).min(1).max(3).optional().describe('One to three things that are so when the job is finished, and that a step can show'),
  why: line(300).optional().describe('When you change the plan: why'),
  askFirst: z.boolean().optional().catch(undefined).describe('true when the job changes, sends or deletes many things: the person sees the plan first, and nothing is done before they agree'),
})
export const tickArgs = z.strictObject({ step: z.number().int().min(1).max(20), state: z.enum(['doing', 'done', 'not-possible']), note: line(300).optional().describe('One line: what came out, or why not') })

export interface PlanStep { what: string; check?: string; who?: string; state: 'open' | 'doing' | 'done' | 'not-possible'; note?: string; /** What must have run before it counts as done. Old plans do not say it. */ needs?: Needs }
export interface Plan { steps: PlanStep[]; needsYes: string[]; why: string | null; /** What must be so at the end. A changed plan that says nothing about it keeps the lines. */ finishedWhen?: string[] }

/** The plan after one more stored step. Anything unreadable leaves it as it was. */
export function planAfter(plan: Plan | null, action: string, args: unknown): Plan | null {
  if (action === 'set') {
    const p = planArgs.safeParse(args)
    if (!p.success) return plan
    // A step that was finished stays finished when the list is written again.
    const before = new Map((plan?.steps ?? []).map((s) => [s.what, s]))
    const finishedWhen = p.data.finishedWhen ?? plan?.finishedWhen
    return { ...(finishedWhen ? { finishedWhen } : {}), steps: p.data.steps.map(({ needs: said, ...s }) => {
      const [old, needs] = [before.get(s.what), said ?? before.get(s.what)?.needs]
      return { ...s, state: s.state ?? old?.state ?? 'open', ...(old?.note ? { note: old.note } : {}), ...(needs ? { needs } : {}) }
    }), needsYes: p.data.needsYes ?? [], why: p.data.why ?? null }
  }
  const t = tickArgs.safeParse(args)
  if (!plan || !t.success || !plan.steps[t.data.step - 1]) return plan
  const steps = plan.steps.map((s, i) => (i === t.data.step - 1 ? { ...s, state: t.data.state, ...(t.data.note ? { note: t.data.note } : {}) } : s))
  // The next step counts as begun by itself. Saying so cost a whole round of the model for every step.
  const next = t.data.state === 'doing' || steps.some((s) => s.state === 'doing') ? -1 : steps.findIndex((s) => s.state === 'open')
  return { ...plan, steps: steps.map((s, i) => (i === next ? { ...s, state: 'doing' as const } : s)) }
}

/** Which step shows which line of "Finished when", as the coworker names them. Small mistakes in the form are read right. */
export function proofIn(v: unknown): Array<[number, string]> {
  const one = (line: unknown, step: unknown): Array<[number, string]> => (/^\d$/.test(String(line)) && typeof step === 'string' ? [[Number(line), step.trim().toLowerCase()]] : [])
  if (Array.isArray(v)) return v.flatMap((x: unknown) => (typeof x === 'object' && x !== null ? one((x as { line?: unknown }).line, (x as { step?: unknown }).step) : []))
  return typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => one(k, x)) : []
}

export const openSteps = (plan: Plan | null): string[] => (plan?.steps ?? []).filter((s) => s.state === 'open' || s.state === 'doing').map((s) => s.what)
export const impossibleSteps = (plan: Plan | null): string[] => (plan?.steps ?? []).filter((s) => s.state === 'not-possible').map((s) => (s.note ? `${s.what} (${s.note})` : s.what))

const MARK: Record<PlanStep['state'], string> = { open: ' ', doing: 'doing', done: 'done', 'not-possible': 'not possible' }
/** A long list is not followed, by small models least of all. */
const OPEN_SHOWN = 7
const SHORT = 50
const finished = (s: PlanStep): boolean => s.state === 'done' || s.state === 'not-possible'
/** Shown to the model at every step, always last, so the talk before it stays still. The next steps in full, the finished ones in a line. */
export function planNote(plan: Plan): string {
  const rows = plan.steps.map((s, i) => ({ s, no: i + 1 }))
  const open = rows.filter((r) => !finished(r.s))
  const closed = rows.filter((r) => finished(r.s)).map((r) => `${r.no} ${r.s.what.length > SHORT ? `${r.s.what.slice(0, SHORT)}…` : r.s.what}${r.s.state === 'done' ? '' : ' (not possible)'}${r.s.note ? `: ${r.s.note}` : ''}`)
  const line = ({ s, no }: { s: PlanStep; no: number }): string => `${no}. [${MARK[s.state]}] ${s.what}${s.who ? ` (${s.who})` : ''}${s.note ? `: ${s.note}` : s.check ? `; check: ${s.check}` : ''}`
  return `Your plan now:\n${[...(closed.length > 0 ? [`Finished: ${closed.join('; ')}.`] : []), ...open.slice(0, OPEN_SHOWN).map(line), ...(open.length > OPEN_SHOWN ? [`(${open.length - OPEN_SHOWN} more steps follow, up to ${plan.steps.length}.)`] : [])].join('\n')}
${plan.finishedWhen ? `Finished when: ${plan.finishedWhen.map((w, i) => `${i + 1}. ${w}`).join('; ')}\n` : ''}When a step is finished, mark it with plan__tick in the same answer as your next call, never alone. The next step then counts as begun by itself. If the plan no longer fits, write a new one with plan__set and say why.`
}

/** What the new plan holds that the person has not agreed to. */
export const newInPlan = (agreed: Plan | null, next: Plan): boolean => {
  const known = new Set([...(agreed?.steps ?? []).map((s) => s.what), ...(agreed?.needsYes ?? [])])
  const [was, now] = [agreed?.finishedWhen ?? [], next.finishedWhen]
  // A line they agreed on may not fall away in silence.
  const otherEnd = now !== undefined && (now.some((w) => !was.includes(w)) || was.some((w) => !now.includes(w)))
  return otherEnd || next.steps.some((s) => !known.has(s.what)) || next.needsYes.some((n) => !known.has(n))
}

export function planTool(db: CoworkerDb): ToolDef {
  return {
    id: 'plan', name: 'Plan', about: 'the plan for this job',
    actions: {
      set: defineAction({
        returns: all({ noted: YES }),
        ownNotes: true, risk: 'D', args: planArgs, planFirst: 'the-plan', newSince: (agreed, next) => { const plan = planAfter(null, 'set', next); return plan === null || newInPlan(planAfter(null, 'set', agreed), plan) },
        describe: 'Write the plan for this job, or a changed one: short steps in order, how each is checked, what will need a yes, and when it is finished. Use it for jobs of more than three steps.',
        summary: (a) => `Plan:\n${a.steps.map((s, i) => `${i + 1}. ${s.what}`).join('\n')}${a.needsYes?.length ? `\nWill ask you first for: ${a.needsYes.join('; ')}` : ''}${a.finishedWhen?.length ? `\nFinished when:\n${a.finishedWhen.map((w) => `- ${w}`).join('\n')}` : ''}`,
        run: async (_a, ctx) => {
          await db.tx((q) => q(`UPDATE "CoworkerJob" SET "planFirst" = 'agreed' WHERE "organizationId" = $1 AND "id" = $2 AND "planFirst" = 'asked'`, ctx.orgId, ctx.jobId))
          return { result: { noted: true }, label: 'public', outsideText: false }
        },
      }),
      tick: defineAction({
        returns: all({ noted: YES }),
        ownNotes: true, risk: 'D', args: tickArgs, planFirst: 'open',
        describe: 'Mark a step of the plan as done or not possible, in the same answer as your next call. The next step then counts as begun by itself.',
        summary: (a) => `Step ${a.step}: ${a.state.replace('-', ' ')}${a.note ? `. ${a.note}` : ''}`,
        run: async () => ({ result: { noted: true }, label: 'public', outsideText: false }),
      }),
    },
  }
}
