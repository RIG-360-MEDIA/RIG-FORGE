/**
 * H-CHAT runner (plan ST0.07.02; RC-X2). Drives the real chat route (or the
 * Bylaws tab for persona C) turn by turn with the simulated user, keeps the
 * conversation across turns, and stops at max turns = required slots + 2.
 * Records per turn the route taken, clarify turns, the final answer, provider
 * and the trace reference, as rows with `turns[]` beside the eval-run row
 * fields (id, type, language, split, provider, answer, outcome).
 *
 *   npx tsx scripts/eval/chat-run.ts --items <chat-forms.jsonl> --user-id <test user> [--persona A|B|C] [--env .env.local] [--out rows.jsonl]
 *
 * In-process: the route handlers are imported and called with a session for
 * the given test user (same code as production). Development splits only;
 * holdout chat forms run only inside run-gate.yml.
 */
import fs from 'node:fs'

import { chatTransport, handlerPoster, tabTransport, type ChatTransport, type RouteTaken, type TurnKind } from './chat-stream'
import { SimUser, type ChatItem, type Persona, type SlotFallback, type SlotName, type Violation } from './sim-user'

export interface ChatTurnRow {
  n: number
  user: string
  dropdown?: { state?: string }
  system: string
  kind: TurnKind
  route: RouteTaken
  status: number
  provider: string | null
  model: string | null
  trace: { queryLogId: string | null }
  /** Filled on clarify turns: what the simulated user read as asked, and how. */
  asked?: SlotName[]
  via?: string
  slots?: Record<string, string>
}

export interface ChatRow {
  id: string
  harness: 'H-CHAT'
  persona: Persona
  type: string | null
  language: string
  split: string
  route: RouteTaken
  turns: ChatTurnRow[]
  clarifyTurns: number
  maxTurns: number
  turnLimitHit: boolean
  finalKind: TurnKind
  answer: string
  provider: string | null
  model: string | null
  reAsks: Violation[]
  simFallbackUses: number
  error?: string
}

export interface ChatRunOptions {
  persona?: Persona
  fallback?: SlotFallback
  /** Called before each turn is sent (n from 1); the composition script kills the primary here. */
  beforeTurn?: (n: number) => void | Promise<void>
  /** Override the transport per persona: C uses the Bylaws tab. */
  tab?: ChatTransport
}

export function maxTurnsFor(item: ChatItem): number {
  return (item.required_slots?.length ?? 0) + 2
}

/** One conversation for one item. Never throws: a failure is recorded in the row. */
export async function runChatItem(item: ChatItem, transport: ChatTransport, opts: ChatRunOptions = {}): Promise<ChatRow> {
  const persona = opts.persona ?? 'A'
  const sim = new SimUser(item, persona, opts.fallback)
  const send = persona === 'C' && opts.tab ? opts.tab : transport
  const maxTurns = maxTurnsFor(item)
  const turns: ChatTurnRow[] = []
  const row = (extra: Partial<ChatRow>): ChatRow => {
    const last = turns[turns.length - 1]
    return {
      id: item.id, harness: 'H-CHAT', persona, type: item.type ?? null, language: item.language, split: item.split ?? 'dev',
      route: last?.route ?? 'unknown', turns, clarifyTurns: turns.filter((t) => t.kind === 'clarify').length, maxTurns,
      turnLimitHit: false, finalKind: last?.kind ?? 'error', answer: last && last.kind !== 'clarify' ? last.system : '',
      provider: last?.provider ?? null, model: last?.model ?? null, reAsks: [...sim.violations], simFallbackUses: sim.fallbackUses, ...extra,
    }
  }
  let message: { text: string; dropdown?: { state?: string } } = sim.opening()
  let conversationId: string | null = null
  try {
    for (let n = 1; n <= maxTurns; n++) {
      await opts.beforeTurn?.(n)
      const res = await send.send({ conversationId, text: message.text, dropdown: message.dropdown })
      conversationId = res.conversationId ?? conversationId
      const turn: ChatTurnRow = {
        n, user: message.text, ...(message.dropdown && Object.keys(message.dropdown).length ? { dropdown: message.dropdown } : {}),
        system: res.text, kind: res.kind, route: res.route, status: res.status, provider: res.provider, model: res.model, trace: res.trace,
        ...(res.slots ? { slots: res.slots } : {}),
      }
      turns.push(turn)
      if (res.kind !== 'clarify') return row({})
      if (n === maxTurns) return row({ turnLimitHit: true, finalKind: 'clarify', answer: '' })
      const reply = await sim.reply(res.text)
      turns[turns.length - 1] = { ...turn, asked: reply.asked, via: reply.via }
      // The dropdown stays as chosen: persona C keeps the state on every turn.
      message = { text: reply.text, dropdown: message.dropdown }
    }
    return row({})
  } catch (e) {
    return row({ finalKind: 'error', error: e instanceof Error ? e.message.slice(0, 200) : 'failed' })
  }
}

function readJsonl<T>(file: string): T[] {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as T)
}

/** In-process wiring: the real route handlers with a session for the test user. */
async function inProcessTransports(userId: string): Promise<{ chat: ChatTransport; tab: ChatTransport }> {
  const { NextRequest } = await import('next/server')
  const { prisma } = await import('../../lib/db')
  const { signToken, COOKIE_NAME } = await import('../../lib/auth')
  const chatRoute = await import('../../app/api/assistant/message/route')
  const tabRoute = await import('../../app/api/nas/bylaws/answer/route')
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, role: true, organizationId: true } })
  if (!user) throw new Error('chat-run: the test user does not exist')
  const token = signToken({ userId: user.id, email: user.email, role: user.role, isOnboarding: false, mustChangePassword: false, organizationId: user.organizationId })
  if (!token) throw new Error('chat-run: could not sign a session (JWT secret not set)')
  const cookie = `${COOKIE_NAME}=${token}`
  const wrap = (post: (r: InstanceType<typeof NextRequest>) => Promise<Response>) => handlerPoster((req) => post(new NextRequest(req)), cookie)
  return { chat: chatTransport(wrap(chatRoute.POST)), tab: tabTransport(wrap(tabRoute.POST)) }
}

async function main() {
  const argv = process.argv.slice(2)
  const opt = (name: string, dflt = '') => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
  const envFile = opt('env', '.env.local')
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
      if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
    }
  }
  const itemsFile = opt('items'), userId = opt('user-id'), out = opt('out', `eval/reports/chat-${Date.now()}.rows.jsonl`)
  if (!itemsFile || !userId) throw new Error('usage: chat-run.ts --items <file> --user-id <test user id> [--persona A|B|C] [--out file]')
  const persona = opt('persona', 'A') as Persona
  const done = new Set(fs.existsSync(out) ? readJsonl<{ id: string }>(out).map((r) => r.id) : [])
  const { chat, tab } = await inProcessTransports(userId)
  for (const item of readJsonl<ChatItem>(itemsFile).filter((i) => !done.has(i.id))) {
    const r = await runChatItem(item, chat, { persona, tab })
    fs.appendFileSync(out, JSON.stringify(r) + '\n')
    console.log(`chat-run: ${r.id} ${r.route} ${r.finalKind} clarify=${r.clarifyTurns} reAsks=${r.reAsks.length}`)
  }
}

if (process.argv[1] && /chat-run\.ts$/.test(process.argv[1])) {
  main().catch((e) => { console.error(e instanceof Error ? e.message.slice(0, 300) : e); process.exit(1) })
}
