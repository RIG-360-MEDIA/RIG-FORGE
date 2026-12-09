/**
 * Project approvals and NOCs (practice gap from the 9 Dec research: none of
 * Monograph, BQE, Ajera, Archdesk, Newforma or Procore tracks Indian
 * statutory approvals with their validity). Pure rules: kinds, statuses,
 * what needs attention today, and which reminder is due. No validity periods
 * are assumed: the person enters "valid until" from the approval letter,
 * because validities differ by state, authority and approval.
 */

export const APPROVAL_KINDS = [
  ['building_sanction', 'Building plan sanction'],
  ['layout_approval', 'Layout / sub-division approval'],
  ['land_use_change', 'Change of land use'],
  ['fire_noc', 'Fire NOC'],
  ['aai_height_noc', 'Airport (AAI) height NOC'],
  ['environment_clearance', 'Environment clearance'],
  ['pollution_consent', 'Pollution board consent (CTE / CTO)'],
  ['structural_safety', 'Structural safety certificate'],
  ['heritage_noc', 'Heritage / NMA NOC'],
  ['forest_tree_noc', 'Forest / tree-felling NOC'],
  ['rera_registration', 'RERA registration'],
  ['completion_certificate', 'Completion certificate'],
  ['occupancy_certificate', 'Occupancy certificate'],
  ['other', 'Other'],
] as const
export type ApprovalKind = (typeof APPROVAL_KINDS)[number][0]
export const KIND_LABEL: Record<string, string> = Object.fromEntries(APPROVAL_KINDS)

export const APPROVAL_STATUSES = ['not_started', 'preparing', 'submitted', 'query_raised', 'approved', 'rejected', 'withdrawn'] as const
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number]
export const STATUS_LABEL: Record<ApprovalStatus, string> = {
  not_started: 'Not started', preparing: 'Preparing', submitted: 'Submitted', query_raised: 'Query raised',
  approved: 'Approved', rejected: 'Rejected', withdrawn: 'Withdrawn',
}

export interface ApprovalLike {
  status: ApprovalStatus
  appliedOn: Date | null
  decidedOn: Date | null
  validUntil: Date | null
  nextActionOn: Date | null
}

const DAY = 86_400_000
const day0 = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
export const daysBetween = (from: Date, to: Date) => Math.round((day0(to) - day0(from)) / DAY)

/** How soon an approved one must be renewed for it to show as expiring. */
export const EXPIRING_DAYS = 60

export type Attention =
  | { level: 'expired'; days: number }
  | { level: 'expiring'; days: number }
  | { level: 'query'; days: number }
  | { level: 'action_due'; days: number }
  | { level: 'waiting'; days: number }
  | { level: 'none' }

/**
 * What needs attention on this approval today, worst first:
 * expired > query raised > next action overdue > expiring > waiting on the authority.
 * `days` is how long ago (expired, query, action) or how far ahead (expiring), or how long it has waited.
 */
export function attention(a: ApprovalLike, today: Date): Attention {
  if (a.status === 'approved' && a.validUntil) {
    const left = daysBetween(today, a.validUntil)
    if (left < 0) return { level: 'expired', days: -left }
  }
  if (a.status === 'query_raised') return { level: 'query', days: a.nextActionOn ? Math.max(0, daysBetween(a.nextActionOn, today)) : 0 }
  if (a.nextActionOn && !['approved', 'rejected', 'withdrawn'].includes(a.status) && daysBetween(a.nextActionOn, today) > 0) {
    return { level: 'action_due', days: daysBetween(a.nextActionOn, today) }
  }
  if (a.status === 'approved' && a.validUntil) {
    const left = daysBetween(today, a.validUntil)
    if (left <= EXPIRING_DAYS) return { level: 'expiring', days: left }
  }
  if (a.status === 'submitted' && a.appliedOn) return { level: 'waiting', days: Math.max(0, daysBetween(a.appliedOn, today)) }
  return { level: 'none' }
}

const RANK: Record<Attention['level'], number> = { expired: 0, query: 1, action_due: 2, expiring: 3, waiting: 4, none: 5 }
export function attentionRank(x: Attention): number { return RANK[x.level] }

/** Reminder points before an approval lapses, in days. */
export const EXPIRY_REMINDERS = [90, 30, 7, 0] as const

/**
 * The reminder due today, as a stable key (so a reminder is sent once), or
 * null. Expiry reminders fire on the first daily run at or after each point;
 * an overdue next action is reminded once per due date.
 */
export function reminderDue(a: ApprovalLike, today: Date, lastKey: string | null): { key: string; text: string } | null {
  if (a.status === 'approved' && a.validUntil) {
    const left = daysBetween(today, a.validUntil)
    const until = a.validUntil.toISOString().slice(0, 10)
    // The tightest point already reached; only that one is sent, so a long-missed run does not send four at once.
    const point = [...EXPIRY_REMINDERS].reverse().find((p) => left <= p)
    if (point !== undefined && left >= -1) {
      const key = `expiry:${point}:${until}`
      if (key !== lastKey) return { key, text: left < 0 ? `lapsed on ${until}` : left === 0 ? `lapses today (${until})` : `lapses in ${left} day${left === 1 ? '' : 's'} (${until})` }
    }
  }
  if (a.nextActionOn && !['approved', 'rejected', 'withdrawn'].includes(a.status) && daysBetween(a.nextActionOn, today) >= 0) {
    const due = a.nextActionOn.toISOString().slice(0, 10)
    // Expiry reminders are for approved ones and action reminders for open ones, so one stored key is enough.
    const key = `action:${due}`
    if (key !== lastKey) return { key, text: `next step was due on ${due}` }
  }
  return null
}

// ── Input ────────────────────────────────────────────────────────────────────

export interface ApprovalInput {
  kind: ApprovalKind
  title: string | null
  authority: string | null
  referenceNo: string | null
  status: ApprovalStatus
  appliedOn: Date | null
  decidedOn: Date | null
  validUntil: Date | null
  nextActionOn: Date | null
  note: string | null
}

function dateOrNull(v: unknown): Date | null | 'bad' {
  if (v === null || v === undefined || v === '') return null
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return 'bad'
  const d = new Date(`${v}T00:00:00.000Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? 'bad' : d
}

function text(v: unknown, max: number): string | null | 'bad' {
  if (v === null || v === undefined) return null
  if (typeof v !== 'string') return 'bad'
  const t = v.trim()
  if (!t) return null
  return t.length > max ? 'bad' : t
}

/** Validates an approval as entered; dates are YYYY-MM-DD. */
export function validateApproval(body: Record<string, unknown>): { value: ApprovalInput } | { error: string } {
  const kind = body.kind
  if (typeof kind !== 'string' || !(kind in KIND_LABEL)) return { error: 'Choose what kind of approval this is' }
  const status = body.status ?? 'not_started'
  if (typeof status !== 'string' || !(APPROVAL_STATUSES as readonly string[]).includes(status)) return { error: 'Unknown status' }
  const title = text(body.title, 120), authority = text(body.authority, 160), referenceNo = text(body.referenceNo, 80), note = text(body.note, 2000)
  if (title === 'bad' || authority === 'bad' || referenceNo === 'bad' || note === 'bad') return { error: 'A text field is too long' }
  if (kind === 'other' && !title) return { error: 'Name the approval' }
  const appliedOn = dateOrNull(body.appliedOn), decidedOn = dateOrNull(body.decidedOn), validUntil = dateOrNull(body.validUntil), nextActionOn = dateOrNull(body.nextActionOn)
  if ([appliedOn, decidedOn, validUntil, nextActionOn].includes('bad')) return { error: 'Dates must be real dates (YYYY-MM-DD)' }
  const v = { appliedOn, decidedOn, validUntil, nextActionOn } as Record<string, Date | null>
  if (v.appliedOn && v.decidedOn && v.decidedOn < v.appliedOn) return { error: 'The decision date is before the application date' }
  if (v.decidedOn && v.validUntil && v.validUntil < v.decidedOn) return { error: '"Valid until" is before the approval date' }
  if (v.validUntil && status !== 'approved') return { error: '"Valid until" is only for an approved one' }
  if (['submitted', 'query_raised', 'approved', 'rejected'].includes(status) && !v.appliedOn) return { error: 'Add the date it was applied for' }
  if (['approved', 'rejected'].includes(status) && !v.decidedOn) return { error: 'Add the date of the decision' }
  return { value: { kind: kind as ApprovalKind, title, authority, referenceNo, status: status as ApprovalStatus, appliedOn: v.appliedOn, decidedOn: v.decidedOn, validUntil: v.validUntil, nextActionOn: v.nextActionOn, note } }
}
