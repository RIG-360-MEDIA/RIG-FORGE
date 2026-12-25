/**
 * Mail and calendar through the account the person chose: Outlook when they turned that part of Microsoft on, else Google.
 * So the coworkers have one set of mail and calendar tools, whatever the firm works with. It is decided on every call, and a
 * sign-in that has ended does not fall back to the other account: an email from the wrong address cannot be called back.
 */
import type { CoworkerDb } from './db'
import type { GoogleDoor, GoogleWho } from './google'
import type { Graph, GraphWho } from './graph'
import { markOf } from './mail-raw'
import { accountOf, sameAccount } from './microsoft-steady'
import { outlookCalendar } from './outlook-calendar'
import { asMailDoor, outlookMail } from './outlook-mail'
import { NotDoneError } from './tools'

export interface TwoAccounts { google: GoogleDoor; graph: Graph; db: CoworkerDb; /** Forge is registered at Microsoft. */ setUp: boolean; now?: () => number }
type Who = GoogleWho & { actionId?: string; signal?: AbortSignal }
type Part = 'mail' | 'calendar'
type Handles = Record<string, unknown>
/** These change something, so the yes for them must have been given for the account of now. */
const WRITES: Readonly<Record<Part, readonly string[]>> = { mail: ['send', 'makeDraft', 'changeDraft', 'sendDraft', 'makeLabel', 'mark'], calendar: ['create', 'move', 'cancel'] }
/** Watched by Forge itself, and only at Google. */
const ONLY_GOOGLE: readonly string[] = ['seen']

export function twoAccounts(o: TwoAccounts): GoogleDoor {
  if (!o.setUp) return o.google
  const calendar = outlookCalendar(o.graph)
  const theirs: Record<Part, Handles> = {
    mail: { ...asMailDoor(outlookMail(o.graph, o.now)) },
    calendar: { ...calendar, create: (w: GraphWho & { actionId?: string }, a: Parameters<typeof calendar.create>[1]) => calendar.create(w, a, markOf(w.actionId ?? '')) },
  }
  /** One handle that asks first whose turn it is. */
  const either = (part: Part, name: string, google: (...a: unknown[]) => Promise<unknown>) => async (w: Who, ...rest: unknown[]): Promise<unknown> => {
    const use = await o.graph.use(w)
    if (WRITES[part].includes(name)) await sameAccount(o.db, w, use)
    const outlook = use.parts.includes(part) ? theirs[part][name] as ((...a: unknown[]) => Promise<unknown>) | undefined : undefined
    if (outlook) return outlook(w, ...rest)
    try { return await google(w, ...rest) } catch (e) {
      throw e instanceof NotDoneError && e.message === `google-${part}-not-connected` ? new NotDoneError(`no-${part}-connected`) : e
    }
  }
  const both = <T extends object>(part: Part, google: T): T => Object.fromEntries(Object.entries(google).map(([name, h]) => [name, typeof h === 'function' && !ONLY_GOOGLE.includes(name) ? either(part, name, h as (...a: unknown[]) => Promise<unknown>) : h])) as T
  const outlook = async (w: GoogleWho, part: Part): Promise<boolean> => (await o.graph.use(w)).parts.includes(part)
  return {
    ...o.google,
    // Whole emails work at Outlook in any case. What this Forge may not read at Google is refused there, one by one.
    mail: { ...both('mail', o.google.mail), whole: true },
    calendar: both('calendar', o.google.calendar),
    outlook, account: async (w, part) => { const use = await o.graph.use(w); return use.parts.includes(part) ? accountOf(use) : null }, wholeMail: async (w) => o.google.mail.whole || outlook(w, 'mail'),
  }
}
