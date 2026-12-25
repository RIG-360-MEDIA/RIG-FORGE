/** "today", "this week" (Monday to Sunday) and "this month" as people in India mean them. */
export type Period = 'today' | 'tomorrow' | 'week' | 'month'

const IST_MS = 330 * 60_000
const DAY_MS = 24 * 60 * 60_000

export function periodOf(period: Period, now: Date): { gte: Date; lt: Date } {
  const local = new Date(now.getTime() + IST_MS)
  const [year, month, date] = [local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()]
  const today = Date.UTC(year, month, date)
  const monday = today - ((local.getUTCDay() + 6) % 7) * DAY_MS
  const [from, to] = period === 'today' ? [today, today + DAY_MS]
    : period === 'tomorrow' ? [today + DAY_MS, today + 2 * DAY_MS]
    : period === 'week' ? [monday, monday + 7 * DAY_MS]
      : [Date.UTC(year, month, 1), Date.UTC(year, month + 1, 1)]
  return { gte: new Date(from - IST_MS), lt: new Date(to - IST_MS) }
}

export const PERIOD_WORDS: Record<Period, string> = { today: 'today', tomorrow: 'tomorrow', week: 'this week', month: 'this month' }
