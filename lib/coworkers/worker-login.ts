/**
 * The worker's own login to the database. It stands on a computer that others use too, so it opens as little as it can:
 * the coworkers' own tables, and of Forge only what stands here, only the rows of the firms that use coworkers. Passwords,
 * bank details of other firms and everything not named here stay shut, whatever the program tries.
 */
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'

type Right = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE'
const READ: readonly Right[] = ['SELECT']
const ADD: readonly Right[] = ['SELECT', 'INSERT']
const WRITE: readonly Right[] = ['SELECT', 'INSERT', 'UPDATE']
const ALL: readonly Right[] = ['SELECT', 'INSERT', 'UPDATE', 'DELETE']

/** Forge's tables the worker uses, and what it may do there. Nothing else of Forge is open. */
export const FORGE_RIGHTS: Readonly<Record<string, readonly Right[]>> = {
  User: READ, CustomRole: READ, Organization: READ, Client: READ, DailyLog: READ, TaskCategory: READ, NasFolderPolicy: READ,
  ProposalSettings: READ, PaymentPlan: READ, PaymentFeeChange: READ, PaymentPhase: READ, PaymentReceipt: READ, PaymentAllocation: READ, PaymentAuditLog: READ,
  RagIndexVersion: READ, TicketComment: READ, Block: READ, MessageReaction: READ, MessageStar: READ,
  ThreadMessage: ADD, ProjectThread: ADD, TaskThread: ADD, Ticket: ADD,
  Notification: ALL, Project: WRITE, ProjectMember: WRITE, Task: WRITE, Proposal: WRITE, AssistantUsage: WRITE,
  ChatMessage: WRITE, Conversation: WRITE, ConversationMember: WRITE,
  // A sign-in that Google ended is taken out, and an address that no phone answers at any more.
  GoogleIntegration: ['SELECT', 'UPDATE', 'DELETE'], PushSubscription: ['SELECT', 'DELETE'],
}
/** Never readable, not even in a row that is open. */
export const SHUT: Readonly<Record<string, readonly string[]>> = { User: ['passwordHash', 'tempPassword', 'waPendingNumber', 'waVerifyCodeHash', 'waVerifyExpiresAt', 'waVerifyAttempts', 'waVerifyLastSentAt'] }
/** Changed in these columns only: a new proposal moves the firm's next number on. */
export const ONLY: Readonly<Record<string, readonly string[]>> = { ProposalSettings: ['data', 'updatedAt'] }
/** One list for all firms: no firm's data stands in it. */
const NO_FIRM: readonly string[] = ['RagIndexVersion']

const name = (s: string): string => { if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(s)) throw new Error(`not a name: ${s}`); return `"${s}"` }
const text = (s: string): string => { if (!/^[A-Za-z0-9_-]{1,64}$/.test(s)) throw new Error(`not a firm's id: ${s}`); return `'${s}'` }

/** What the database keeps of a password. Made here, so that the password itself never travels there or into its log. */
export function scram(password: string, salt = randomBytes(16)): string {
  const rounds = 4096
  const key = pbkdf2Sync(password, salt, rounds, 32, 'sha256')
  const hmac = (k: Buffer, s: string): Buffer => createHmac('sha256', k).update(s).digest()
  return `SCRAM-SHA-256$${rounds}:${salt.toString('base64')}$${createHash('sha256').update(hmac(key, 'Client Key')).digest('base64')}:${hmac(key, 'Server Key').toString('base64')}`
}

export interface Column { table: string; column: string }
export interface LoginPlan { role: string; schema: string; /** Null, in tests only: every firm. */ firms: readonly string[] | null; /** Every table that is there, with its columns. */ columns: readonly Column[]; /** What `scram` made. Left out: the password stays. */ secret?: string }

/** In order, each safe to run again. One by one, so that no table of Forge is held for longer than a moment. */
export function loginSteps(p: LoginPlan): string[] {
  const [role, schema] = [name(p.role), name(p.schema)]
  if (p.firms?.length === 0) throw new Error('no firm named')
  if (p.secret && !/^SCRAM-SHA-256\$[\w:$+/=]+$/.test(p.secret)) throw new Error('not a made secret')
  const tables = [...new Set(p.columns.map((c) => c.table))]
  const at = (t: string): string => `${schema}.${name(t)}`
  const rule = (t: string, which: string): string[] => [`DROP POLICY IF EXISTS "coworkers worker" ON ${at(t)}`, `CREATE POLICY "coworkers worker" ON ${at(t)} FOR ALL TO ${role} USING (${which}) WITH CHECK (${which})`]
  const ours = tables.filter((t) => t.startsWith('Coworker'))
  const theirs = Object.entries(FORGE_RIGHTS).filter(([t]) => tables.includes(t))
  const columnsOf = (t: string): string[] => p.columns.filter((c) => c.table === t && !SHUT[t]?.includes(c.column)).map((c) => name(c.column))
  return [
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${p.role}') THEN CREATE ROLE ${role}; END IF; END $$`,
    `ALTER ROLE ${role} LOGIN NOINHERIT NOCREATEDB NOCREATEROLE CONNECTION LIMIT 12${p.secret ? ` PASSWORD '${p.secret}'` : ''}`,
    `REVOKE ALL ON ALL TABLES IN SCHEMA ${schema} FROM ${role}`,
    `GRANT USAGE ON SCHEMA ${schema} TO ${role}`,
    ...ours.flatMap((t) => [`GRANT ${ALL.join(', ')} ON ${at(t)} TO ${role}`, ...rule(t, 'true')]),
    `DO $$ DECLARE s record; BEGIN FOR s IN SELECT c.oid::regclass AS n FROM pg_class c WHERE c.relnamespace = '${schema}'::regnamespace AND c.relkind = 'S' AND c.relname LIKE 'Coworker%' LOOP EXECUTE format('GRANT USAGE ON SEQUENCE %s TO ${role}', s.n); END LOOP; END $$`,
    ...theirs.flatMap(([t, rights]) => [
      ...(ONLY[t] ? [`GRANT UPDATE (${ONLY[t]!.map(name).join(', ')}) ON ${at(t)} TO ${role}`] : []),
      ...(SHUT[t] ? rights.map((r) => `GRANT ${r} (${columnsOf(t).join(', ')}) ON ${at(t)} TO ${role}`) : [`GRANT ${rights.join(', ')} ON ${at(t)} TO ${role}`]),
      ...rule(t, p.firms === null || NO_FIRM.includes(t) ? 'true' : `${t === 'Organization' ? '"id"' : '"organizationId"'} IN (${p.firms.map(text).join(', ')})`),
    ]),
  ]
}
