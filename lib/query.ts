/**
 * Safe readers for query-string values. `parseInt('abc')` is NaN, NaN survives
 * Math.min/Math.max, and Prisma then throws on `take: NaN`: a typo in a URL was
 * a 500. These return a usable value or the default instead.
 */

/** A page size from `?limit=`: an integer clamped to 1..max, else `fallback`. */
export function pageSize(raw: string | null, fallback: number, max: number): number {
  const n = raw === null || raw.trim() === '' ? NaN : Number(raw)
  if (!Number.isFinite(n)) return fallback
  return Math.min(Math.max(Math.trunc(n), 1), max)
}

/** The value when it is one of `allowed`, else undefined (an unknown filter is ignored). */
export function oneOf<T extends string>(raw: string | null, allowed: readonly T[]): T | undefined {
  return raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as T) : undefined
}

/** A pagination cursor: a record id, else undefined (a NUL byte or quote in it reached the database). */
export function cursorParam(raw: string | null): string | undefined {
  return raw && /^[A-Za-z0-9_-]{1,64}$/.test(raw) ? raw : undefined
}
