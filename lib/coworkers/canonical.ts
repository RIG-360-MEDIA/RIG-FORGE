/** Canonical JSON and hashing: one byte form for one value, so an approval can be tied to exact content. */
import { createHash } from 'node:crypto'

const MAX_DEPTH = 32

/** Sorted-key JSON. Throws on anything JSON cannot hold exactly (undefined, NaN, dates, very deep values). */
export function canonicalJson(value: unknown, depth = 0): string {
  if (depth > MAX_DEPTH) throw new TypeError('value is nested too deeply')
  if (value === null || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'string') {
    // Postgres jsonb cannot store NUL or lone surrogates; refuse here, before anything is hashed.
    if (value.includes('\u0000') || !isWellFormed(value)) throw new TypeError('text contains characters that cannot be stored')
    return JSON.stringify(value)
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('number is not finite')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v, depth + 1)).join(',')}]`
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) throw new TypeError('only plain objects are allowed')
    const obj = value as Record<string, unknown>
    const parts = Object.keys(obj)
      .sort()
      .map((k) => `${canonicalJson(k, depth + 1)}:${canonicalJson(obj[k], depth + 1)}`)
    return `{${parts.join(',')}}`
  }
  throw new TypeError(`cannot represent ${typeof value}`)
}

function isWellFormed(s: string): boolean {
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s)
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export interface ActionIdentity {
  orgId: string
  userId: string
  projectId: string | null
  coworkerId: string
  jobId: string
  tool: string
  action: string
  args: unknown
}

/** The fingerprint a yes is tied to: who, where, which job, and the exact content. */
export function actionHash(a: ActionIdentity): string {
  const { orgId, userId, projectId, coworkerId, jobId, tool, action, args } = a
  return sha256Hex(canonicalJson({ v: 1, orgId, userId, projectId, coworkerId, jobId, tool, action, args }))
}
