/**
 * Private-content labels (system 6.1, M05). A job's label belongs to Forge, not the engine, and only gets
 * stricter. Everything made from labelled content inherits the label.
 *
 * public: any model. work: task and project names. private: our machines only. identity: no model at all.
 */
export const LABELS = ['public', 'work', 'private', 'identity'] as const
export type Label = (typeof LABELS)[number]

export function labelRank(l: Label): number {
  return LABELS.indexOf(l)
}

/** An unknown or missing label counts as private: unlabelled content is never assumed safe. */
export function parseLabel(v: unknown): Label {
  return (LABELS as readonly unknown[]).includes(v) ? (v as Label) : 'private'
}

export function strictest(...labels: readonly unknown[]): Label {
  return labels.map(parseLabel).reduce<Label>((a, b) => (labelRank(b) > labelRank(a) ? b : a), 'public')
}

/**
 * What a person types is never public. It is "work", and "private" when it holds contact details, id numbers,
 * keys or money. A first rule, on the careful side; the firm's own table of private content comes later.
 */
export function labelOfTyped(text: string): Label {
  return /[\w.+-]+@[\w-]+\.\w|(?:\d[ -]?){9,}\d|\b[A-Z]{5}\d{4}[A-Z]\b|\b(?:sk|pk|ghp|gho|xox[abp]|AKIA|AIza|ya29)[-_A-Za-z0-9.]{12,}|(?:₹|\$|€|£|\bRs\.?|\bINR\b)\s*\d|\d\s*(?:lakhs?|crores?|लाख|करोड़)|password|passcode|aadhaar|aadhar|\bPAN\b|\bOTP\b/iu.test(text) ? 'private' : 'work'
}

export interface ModelPlacement {
  /** Set by RIG only: the model runs on RIG or firm machines. */
  isPrivate: boolean
  /** The firm's admin allows this service for task and project names. */
  workAllowed: boolean
  /** The service's recorded terms: paid, and does not train on what is sent. */
  paidNoTraining: boolean
}

export type LabelDecision =
  | { ok: true }
  | { ok: false; reason: 'identity-content' | 'private-content' | 'work-content-not-allowed' }

export function modelMayRead(label: Label, m: ModelPlacement): LabelDecision {
  if (label === 'identity') return { ok: false, reason: 'identity-content' }
  if (m.isPrivate || label === 'public') return { ok: true }
  if (label === 'private') return { ok: false, reason: 'private-content' }
  return m.workAllowed && m.paidNoTraining ? { ok: true } : { ok: false, reason: 'work-content-not-allowed' }
}
