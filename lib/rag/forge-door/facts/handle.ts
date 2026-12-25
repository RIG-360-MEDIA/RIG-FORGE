/**
 * One request of the engine for app facts, from raw bytes to signed answer.
 * The firm comes from the signature, the people from the app's own grant;
 * nothing the engine writes decides either.
 */
import { runWithOrg } from '@/lib/tenant-context'

import { readCapped } from '../body'
import { byFirm } from '../config'
import { askFixed, PROJECT_CARDS } from './ask'
import { grantSecret, readGrant } from './grant'
import { answerHeaders, Gate, type Signed } from './protocol'
import { projectCards } from './q-cards'
import { viewerFor } from './rights'

const BIGGEST = 32 * 1024
/** One question of a person needs at most a few facts. */
const PER_GRANT = 12

type Env = Record<string, string | undefined>
export interface Deps { env: Env; gate: Gate; uses: Map<string, number>; now: () => Date }

const shared: Deps = { env: process.env, gate: new Gate(), uses: new Map(), now: () => new Date() }

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', ...headers } })
const refuse = (status: number, error: string): Response => json(status, { success: false, data: null, error })

async function read(request: Request): Promise<string | null> {
  return (await readCapped(request, BIGGEST))?.toString('utf8') ?? null
}

export async function handleFacts(request: Request, deps: Deps = shared): Promise<Response> {
  if (deps.env.FORGE_DOOR?.trim() !== 'on') return refuse(404, 'Not found')
  const body = await read(request)
  if (body === null) return refuse(413, 'Too long')
  const signed: Signed | null = deps.gate.check(request.headers, body, (firm) => byFirm(firm, deps.env)?.key ?? null)
  const firm = signed && byFirm(signed.firm, deps.env)
  if (!signed || !firm) return refuse(401, 'Not let in')

  const answer = (data: unknown): Response => {
    const text = JSON.stringify({ success: true, data, error: null })
    return new Response(text, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', ...answerHeaders(firm.key, signed, text) } })
  }
  let given: { ask?: unknown; args?: unknown; grant?: unknown }
  try { given = JSON.parse(body) as typeof given } catch { return refuse(400, 'Not readable') }
  if (typeof given.ask !== 'number') return refuse(400, 'No such question')

  try {
    if (given.ask === PROJECT_CARDS) {
      const projects = await runWithOrg(firm.organizationId, projectCards)
      // The one question without a person: each use leaves a line, with no content.
      console.info(`[forge-door] the project list was given to the key of firm ${signed.firm}: ${projects.length} projects`)
      return answer({ projects, at: deps.now().toISOString() })
    }
    const secret = grantSecret(deps.env)
    const raw = typeof given.grant === 'string' ? given.grant : ''
    const grant = secret ? readGrant(secret, raw, deps.now().getTime()) : null
    if (!grant || grant.firm !== signed.firm || grant.org !== firm.organizationId) return refuse(403, 'Not allowed')
    if (!grant.asks.includes(given.ask)) return given.ask >= 1 && given.ask <= 9 ? refuse(403, 'Not allowed') : refuse(400, 'No such question')
    const used = (deps.uses.get(raw) ?? 0) + 1
    if (used > PER_GRANT) return refuse(429, 'Too many questions')
    if (deps.uses.size > 5000) deps.uses.clear()
    deps.uses.set(raw, used)

    const number = given.ask
    const got = await runWithOrg(grant.org, async () => {
      const viewer = await viewerFor(grant.org, grant.readers, grant.private)
      return viewer ? { facts: await askFixed(viewer, number, given.args, deps.now()) } : null
    })
    if (!got) return refuse(403, 'Not allowed')
    if (!got.facts) return refuse(400, 'No such question')
    return answer({ ...got.facts, at: deps.now().toISOString() })
  } catch (e) {
    console.error('[forge-door] a fact could not be read:', e instanceof Error ? e.name : 'unknown error') // the message could hold data
    return refuse(500, 'Something went wrong here')
  }
}
