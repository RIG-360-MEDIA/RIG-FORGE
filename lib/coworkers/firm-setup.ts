/**
 * What a firm still has to do before coworkers work well (S15). Every line is worked out from what is there now, so it turns
 * green by itself when the thing is done, and back when it is undone. There is nothing to tick off.
 */
import { workerSilent } from './alerts'
import type { CoworkerDb, Query } from './db'
import type { ModelChecked } from './model-checks'
import { clockWords, hoursOf, opensAt } from './model-hours'
import { lastChecks } from './checks'
import type { Person } from './passkeys'
import { isAdmin } from './staff'

export type SetupId = 'worker' | 'model' | 'key' | 'storage' | 'letterhead' | 'staff' | 'rules' | 'computers' | 'alerts'
/** `ready`, `missing`: it does not work well without. `try`: it is there, but nobody knows yet whether it works. `free`: not needed to begin. */
export type SetupState = 'ready' | 'missing' | 'try' | 'free'
/** `open`: a place on this page. `forge`: another page of Forge. `check`: asks this model a few questions now. `again`: looks once more. */
export interface SetupButton { words: string; does: 'open' | 'forge' | 'check' | 'again'; to: string }
export interface SetupLine { id: SetupId; name: string; state: SetupState; says: string; button: SetupButton }
export interface SetupView { ready: boolean; missing: number; lines: SetupLine[] }

const DAY = 86_400_000
const FRESH = 14 * DAY
const line = (id: SetupId, name: string, state: SetupState, says: string, button: SetupButton): SetupLine => ({ id, name, state, says, button })
const open = (words: string, to: string): SetupButton => ({ words, does: 'open', to })
const forge = (words: string, to: string): SetupButton => ({ words, does: 'forge', to })
const s = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${n} ${many}`)

/** `companyFiles`: the firm's file server is connected in Forge's settings. */
export async function firmSetup(db: CoworkerDb, who: Person, o: { companyFiles: boolean; now?: number }): Promise<SetupView | null> {
  const now = new Date(o.now ?? Date.now())
  return db.tx(async (q) => {
    if (!(await isAdmin(q, who))) return null
    const lines = [await worker(q, now), ...(await models(q, who.orgId, now)), await storage(q, who.orgId, o.companyFiles), await letterhead(q, who.orgId), await staff(q, who.orgId), await rules(q, who.orgId), await computers(q, who.orgId, now), await alerts(q, who.orgId)]
    const missing = lines.filter((l) => l.state === 'missing').length
    return { ready: missing === 0, missing, lines }
  })
}

async function worker(q: Query, now: Date): Promise<SetupLine> {
  const ever = (await q(`SELECT 1 AS x FROM "CoworkerWorker" LIMIT 1`)).length > 0
  const good = ever && !(await workerSilent(q, now))
  return line('worker', 'The program that does the work', good ? 'ready' : 'missing', good ? 'It runs.' : ever ? 'It gives no sign of life. RIG knows, or tell them.' : 'It was never started here. RIG starts it.', { words: 'Look again', does: 'again', to: '' })
}

interface ModelRow { id: string; name: string; isPrivate: boolean; marks: string[]; free: boolean; settings: unknown }
async function models(q: Query, org: string, now: Date): Promise<SetupLine[]> {
  const rows = await q<ModelRow>(`SELECT * FROM (SELECT DISTINCT ON ("id") "id","name","isPrivate","marks","enabled","settings",("inMicros" = 0 AND "outMicros" = 0) AS "free" FROM "CoworkerModel" WHERE "organizationId" IN ($1, '*') ORDER BY "id", ("organizationId" = $1) DESC) m WHERE "enabled" ORDER BY "isPrivate" DESC, "name"`, org)
  if (rows.length === 0) return [line('model', 'A model', 'missing', 'No model is turned on. Without one nothing can be answered.', open('Choose a model', 'models'))]
  const { done } = await lastChecks(q, org, 'model')
  // The last answer counts, whether it was a check or real work.
  const calls = await q<{ id: string; good: Date | null; bad: Date | null }>(`SELECT "modelId" AS "id", max("finishedAt") FILTER (WHERE "status" = 'done') AS "good", max("finishedAt") FILTER (WHERE "status" = 'failed' AND NOT COALESCE("reason", '') IN ('stopped','too-long','stronger-too-long','interrupted')) AS "bad" FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "createdAt" > $2::timestamptz GROUP BY 1`, org, new Date(now.getTime() - FRESH).toISOString())
  const stateOf = (m: ModelRow): 'works' | 'fails' | 'not-tried' => {
    const [c, k] = [calls.find((x) => x.id === m.id), done.get(m.id)]
    const checked = k?.result as ModelChecked | undefined
    const checkAt = k && checked && !checked.why && now.getTime() - k.at.getTime() < FRESH ? k.at.getTime() : 0
    const [good, bad] = [Math.max(c?.good?.getTime() ?? 0, checked?.ok ? checkAt : 0), Math.max(c?.bad?.getTime() ?? 0, checked?.ok ? 0 : checkAt)]
    return good === 0 && bad === 0 ? 'not-tried' : good >= bad ? 'works' : 'fails'
  }
  const works = rows.find((m) => stateOf(m) === 'works')
  const first = works ?? rows[0]!
  const check: SetupButton = { words: 'Check it now', does: 'check', to: first.id }
  const hours = hoursOf(first.settings)
  const off = hours !== null && opensAt(hours, now) !== null
  const out = [works ? line('model', 'A model', 'ready', `${works.name} works.`, open('See the models', 'models')) : off ? line('model', 'A model', 'try', `${first.name} is off at this time of day. It is on from ${clockWords(hours!.from)} to ${clockWords(hours!.to)}.`, open('See the models', 'models')) : stateOf(first) === 'fails' ? line('model', 'A model', 'missing', `${first.name} gave no good answer the last time.`, check) : line('model', 'A model', 'try', `${first.name} is turned on. Nobody has asked it anything yet.`, check)]

  const outside = rows.filter((m) => !m.isPrivate)
  if (outside.length === 0) return [...out, line('key', 'A key for the model', 'ready', 'Your model runs on our own machine and needs no key.', open('See the models', 'models'))]
  const limit = (await q(`SELECT 1 AS x FROM "CoworkerBudget" WHERE "organizationId" = $1 AND "scope" = 'firm' AND "target" = '*' AND "limitMicros" > 0`, org)).length > 0
  if (!limit && outside.some((m) => !m.free)) return [...out, line('key', 'A key for the model', 'missing', 'There is no money limit for this month. Until you set one, no paid model is asked.', open('Set a limit', 'models'))]
  const [bad, open1] = [outside.find((m) => stateOf(m) === 'fails'), outside.find((m) => stateOf(m) === 'not-tried')]
  if (bad) return [...out, line('key', 'A key for the model', 'missing', `${bad.name} did not answer the last time. Its key may be wrong or used up.`, open('Look at the key', 'models'))]
  return [...out, open1 ? line('key', 'A key for the model', 'try', `Nobody knows yet whether the key of ${open1.name} works.`, { words: 'Check it now', does: 'check', to: open1.id }) : line('key', 'A key for the model', 'ready', 'The key works.', open('See the models', 'models'))]
}

const has = async (q: Query, table: string): Promise<boolean> => (await q<{ t: string | null }>(`SELECT to_regclass($1)::text AS t`, `"${table}"`))[0]?.t != null

async function storage(q: Query, org: string, companyFiles: boolean): Promise<SetupLine> {
  const n = (await has(q, 'GoogleIntegration')) ? (await q<{ n: number }>(`SELECT count(*)::int AS n FROM "GoogleIntegration" g JOIN "User" u ON u."id" = g."userId" AND u."organizationId" = $1 AND u."isActive"`, org))[0]!.n : 0
  const parts = [...(companyFiles ? ['your file server is connected'] : []), ...(n > 0 ? [`${s(n, 'person has', 'people have')} connected Google Drive`] : [])]
  const says = parts.length > 0 ? `${parts.join(', and ')}.` : 'Finished files stay in the job until someone saves them. Connect Google Drive, so they can be put there.'
  return line('storage', 'A place for files', parts.length > 0 ? 'ready' : 'missing', says.charAt(0).toUpperCase() + says.slice(1), forge(parts.length > 0 ? 'See the files' : 'Connect Google Drive', '/dashboard/workspace?tab=drive'))
}

async function letterhead(q: Query, org: string): Promise<SetupLine> {
  const [r] = (await has(q, 'ProposalSettings')) ? await q<{ firm: Record<string, unknown> | null }>(`SELECT "data"->'firm' AS "firm" FROM "ProposalSettings" WHERE "organizationId" = $1`, org) : []
  const filled = (k: string): boolean => typeof r?.firm?.[k] === 'string' && (r.firm[k] as string).trim() !== ''
  const wanted: Array<[string, string]> = [['name', 'name'], ['address', 'address'], ['phone', 'phone number'], ['signatoryName', 'who signs']]
  const gaps = wanted.filter(([k]) => !filled(k)).map(([, w]) => w)
  return line('letterhead', 'Your letterhead', gaps.length === 0 ? 'ready' : 'missing', gaps.length === 0 ? 'Letters get your name, address and who signs.' : `Letters still miss: ${gaps.join(', ')}.`, forge(gaps.length === 0 ? 'See it' : 'Fill it in', '/dashboard/workspace?tab=proposals'))
}

async function staff(q: Query, org: string): Promise<SetupLine> {
  const [n] = await q<{ people: number; device: number }>(
    `SELECT count(*)::int AS "people", (count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "CoworkerPasskey" k WHERE k."organizationId" = $1 AND k."userId" = u."id" AND k."removedAt" IS NULL)))::int AS "device" FROM "User" u WHERE u."organizationId" = $1 AND u."isActive"`, org)
  const [people, device] = [n!.people, n!.device]
  if (device === 0) return line('staff', 'Your people', 'missing', 'Nobody has set up a device for the check before a mail or a payment. Begin with your own.', open('Set up my device', 'devices'))
  return line('staff', 'Your people', 'ready', `${s(people, 'person works', 'people work')} here. ${device === people ? 'All have' : `${s(device, 'has', 'have')}`} a device for the check before a mail goes out.${device < people ? ' The others are asked when they need it.' : ''}`, forge('See your people', '/dashboard/people'))
}

async function rules(q: Query, org: string): Promise<SetupLine> {
  const [n] = await q<{ rules: number; rights: number; checks: number }>(
    `SELECT (SELECT count(*)::int FROM "CoworkerRule" WHERE "organizationId" = $1 AND "revokedAt" IS NULL AND ("expiresAt" IS NULL OR "expiresAt" > now())) AS "rules", (SELECT count(*)::int FROM "CoworkerRight" WHERE "organizationId" = $1 AND "endedAt" IS NULL) AS "rights", (SELECT count(*)::int FROM "CoworkerFirmCheck" WHERE "organizationId" = $1 AND "status" = 'on') AS "checks"`, org)
  const parts = [...(n!.rules > 0 ? [s(n!.rules, 'rule for a yes', 'rules for a yes')] : []), ...(n!.rights > 0 ? [s(n!.rights, 'thing closed', 'things closed')] : []), ...(n!.checks > 0 ? [s(n!.checks, 'check of finished work', 'checks of finished work')] : [])]
  return parts.length > 0 ? line('rules', 'Your rules', 'ready', `You set: ${parts.join(', ')}.`, open('See the rules', 'rules')) : line('rules', 'Your rules', 'free', 'You set none, so the safe ones count: everything that changes or leaves asks its person first.', open('Set a rule', 'rules'))
}

async function computers(q: Query, org: string, now: Date): Promise<SetupLine> {
  const [n] = await q<{ all: number; week: number }>(`SELECT count(*)::int AS "all", (count(*) FILTER (WHERE "seenAt" > $2::timestamptz))::int AS "week" FROM "CoworkerComputer" WHERE "organizationId" = $1 AND "removedAt" IS NULL`, org, new Date(now.getTime() - 7 * DAY).toISOString())
  return n!.all > 0 ? line('computers', 'Computers', 'ready', `${s(n!.all, 'computer is', 'computers are')} linked, ${n!.week} used this week.`, open('See the computers', 'computers')) : line('computers', 'Computers', 'free', 'None is linked. You only need one for work in a browser or in programs on a PC.', open('Link a computer', 'computers'))
}

async function alerts(q: Query, org: string): Promise<SetupLine> {
  const [t] = await q<{ name: string }>(`SELECT u."name" FROM "CoworkerAlertTo" t JOIN "User" u ON u."id" = t."userId" AND u."organizationId" = $1 AND u."isActive" WHERE t."organizationId" = $1`, org)
  return t ? line('alerts', 'Who is told', 'ready', `${t.name} is told when something is wrong.`, open('Change it', 'alerts')) : line('alerts', 'Who is told', 'missing', 'Nobody is named to be told when something is wrong. An admin is told until then.', open('Choose someone', 'alerts'))
}
