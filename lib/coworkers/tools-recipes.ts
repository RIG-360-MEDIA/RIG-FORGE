/**
 * Ready recipes for a website: the program goes through steps the person kept, and checks before each one that it is on
 * the same kind of page and that the very same field or button is there. When not, it stops and the coworker goes on by
 * looking. A recipe never sends: what would change something still needs `site.send` and its yes.
 */
import { z } from 'zod'

import { PAGE_GIVES, seen, SiteAnswers, type Seen } from './browser-answers'
import { type BrowserHands, type Where } from './browser-hands'
import { keptRecipes, type Recipe, type Recipes } from './browser-recipes'
import { placeOf, put, stepWords, type RecipeStep } from './browser-steps'
import type { CoworkerDb } from './db'
import { all, T, YES } from './gives'
import { controlRefusal, fieldKind, pageRefusal } from './refusals'
import { defineAction, NotDoneError, type ToolContext, type ToolDef } from './tools'

const placesShape = z.object({ address: z.string(), found: z.array(z.object({ n: z.number().nullable(), count: z.number() })) })
const typedShape = z.object({ page: z.string(), wrong: z.array(z.string()) })
/** `steps` and `site`: put in by the program, for the person's card. */
interface RunArgs { recipe: string; values?: Record<string, string>; browser?: Where; steps?: string; site?: string }
const given = z.record(z.string().min(1).max(250), z.string().max(20_000)).refine((v) => Object.keys(v).length <= 100, 'at most 100').describe('Name → value, for everything it needs')
const secret = (label: string): boolean => fieldKind({ label, type: 'text' }) !== 'ordinary'

/** Where ready steps end by themselves: from here on the person's yes is needed. */
const SENDS = 'this would change something on the site'
interface Walk { page: string | null; last: { value: Seen; personal: boolean } | null }

export function recipeTools(p: { hands: BrowserHands; db: CoworkerDb; recipes: Recipes; forgeHosts: readonly string[] }): ToolDef[] {
  const see = new SiteAnswers(p)

  /** One step. The answer is null when it was done, or why it was not. */
  const go = async (ctx: ToolContext, where: Where, w: Walk, step: Exclude<RecipeStep, { do: 'open' }>, no: number, values: Readonly<Record<string, string>>): Promise<string | null> => {
    const page = w.page
    if (page === null) return 'the page is closed'
    const fields = step.do === 'type' || step.do === 'search' ? step.fields : []
    const button = step.do === 'press' || step.do === 'search' ? put(step.name, values) : null
    if (fields.some(secret) || (button !== null && controlRefusal({ text: button }))) return 'only the person may do this step'
    const names = [...fields.map((name) => ({ kind: 'field', name })), ...(button === null ? [] : [{ kind: 'press', name: button }])]
    const { value: there } = await p.hands.ask(ctx, where, 'site.where', { page, names }, placesShape, { part: `r${no}-where` })
    if (placeOf(there.address) !== step.at) return 'this is another page'
    const bad = there.found.findIndex((f) => f.count !== 1)
    if (bad >= 0) return `"${names[bad]?.name ?? ''}" ${there.found[bad]?.count ? 'is there more than once' : 'is not there'}`
    const mine = Object.fromEntries(fields.map((f) => [f, values[f] ?? '']))
    const n = there.found.at(-1)?.n
    if (step.do === 'type') {
      const { value: t } = await p.hands.ask(ctx, where, 'site.type', { page, values: mine }, typedShape, { part: `r${no}` })
      w.page = t.page; w.last = null
      return t.wrong.length > 0 ? `the page did not take ${t.wrong.join(', ')}` : null
    }
    const args = step.do === 'next' ? { page } : { page, n, name: button, ...(step.do === 'search' ? { values: mine } : {}) }
    const got = await p.hands.ask(ctx, where, `site.${step.do}`, { most: see.room(ctx), ...args }, seen, { part: `r${no}` })
    if (got.value.last) return 'there is no next page'
    w.page = got.value.page; w.last = got
    return got.value.stopped ? SENDS : null
  }

  const walk = async (ctx: ToolContext, where: Where, r: Recipe, values: Readonly<Record<string, string>>): Promise<{ w: Walk; done: number; why: string | null }> => {
    const [first, ...rest] = r.steps
    if (first?.do !== 'open' || pageRefusal(first.address, p.forgeHosts)) throw new NotDoneError('not-allowed')
    if (where === 'own') await p.hands.bringSignIn(ctx, first.address)
    const opened = await p.hands.ask(ctx, where, 'site.open', { address: first.address, most: see.room(ctx), ...(await see.back(ctx)) }, seen, { part: 'r0' })
    const w: Walk = { page: opened.value.page, last: opened }
    for (const [i, step] of rest.entries()) {
      if (step.do === 'open') return { w, done: i + 1, why: 'not-allowed' }
      let why: string | null
      try { why = await go(ctx, where, w, step, i + 1, values) } catch (e) { if (!(e instanceof NotDoneError)) throw e; why = e.message; w.last = null }
      if (why !== null) return { w, done: i + 1, why }
    }
    return { w, done: r.steps.length, why: null }
  }

  return [{
    id: 'recipe', name: 'Ready steps', about: 'ready steps for a website you know', oneAtATime: true,
    actions: {
      run: defineAction<RunArgs>({
        returns: PAGE_GIVES, risk: 'D', longText: true,
        args: z.strictObject({ recipe: z.string().min(3).max(60).describe('Its id, from site__open'), values: given.optional(), browser: z.enum(['own', 'person']).optional() }),
        describe: 'Go through ready steps the person kept for a website. It stops where the page has changed; then go on yourself. It never sends anything.',
        summary: (a) => `Go through the ready steps ${a.steps ? `"${a.steps}" on ${a.site}` : a.recipe}${a.values ? ` with ${Object.keys(a.values).join(', ')}` : ''}`.slice(0, 400),
        refuse: (a) => (Object.keys(a.values ?? {}).some(secret) ? 'N02' : null),
        outgoing: (a) => Object.values(a.values ?? {}).map((value) => ({ kind: 'search-words' as const, value })),
        // When the person is asked, they read the name they kept them under, not a number.
        prepare: async ({ recipe, values, browser }, ctx) => {
          const [r] = await p.db.tx((q) => keptRecipes(q, ctx, { id: recipe }))
          return { recipe, ...(values ? { values } : {}), ...(browser ? { browser } : {}), ...(r ? { steps: r.name, site: r.site } : {}) }
        },
        run: async (a, ctx) => {
          const [r] = await p.db.tx((q) => keptRecipes(q, ctx, { id: a.recipe }))
          if (!r) throw new NotDoneError('no-such-recipe')
          const lacking = r.inputs.filter((i) => !a.values?.[i])
          if (lacking.length > 0) throw new NotDoneError(`missing-values: ${lacking.join(', ')}`)
          const where: Where = a.browser ?? 'own'
          const { w, done, why } = await walk(ctx, where, r, a.values ?? {})
          // Only the last step may be the sending. Before it, a press that would change something means the page is another one now.
          const sends = why === SENDS && done === r.steps.length - 1
          await p.recipes.ran(ctx, r.id, why === null || sends)
          const at = w.last ?? (await p.hands.ask(ctx, where, 'site.look', { most: see.room(ctx) }, seen, { part: 'r-end' }))
          const words = why === null ? `All ${done} ready steps are done.` : sends ? `The ready steps are done up to the sending, ${done} of ${r.steps.length}. Go on with site__send.` : `The ready steps stopped after ${done} of ${r.steps.length}: ${why}. Go on from this page yourself.`
          return see.shown(ctx, where, at.value, at.personal, { steps: { done, of: r.steps.length } }, [words])
        },
      }),
      save: defineAction({
        returns: all({ suggested: YES, name: T, steps: z.array(T), needs: z.array(T) }), risk: 'D',
        args: z.strictObject({
          name: z.string().trim().min(3).max(120).describe('What it does, such as "Find a tender by words"'),
          changing: z.record(z.string().trim().min(1).max(120).regex(/^[^{}]+$/), z.string().min(1).max(200)).refine((v) => Object.keys(v).length <= 10, 'at most 10').optional().describe('Words you pressed that are different every time: a name for them → the words'),
        }),
        describe: 'Suggest what you just did on this website, or what the person showed you, as ready steps for next time. The person decides. What you typed is not kept, only the names of the fields.',
        summary: (a) => `Suggest ready steps: ${a.name}`,
        run: async (a, ctx) => {
          const got = await p.recipes.suggest(ctx, { name: a.name, changing: a.changing ?? {} })
          if (!got.ok) throw new NotDoneError(got.why)
          return { result: { suggested: true, name: a.name, steps: stepWords(got.recipe.steps), needs: got.recipe.inputs, note: 'It can be used after the person kept it.' }, label: 'work', outsideText: true }
        },
      }),
    },
  }]
}
