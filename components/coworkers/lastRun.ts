import { indiaDate, nextTime, type Rule } from '@/lib/coworkers/when'

/** Finished words: did it run, and did it do the work? */
const ENDED: Record<string, string> = { worked: 'Last time: done', partly: 'Last time: partly done, needs a look', 'nothing-new': 'Last time: nothing new', stuck: 'Last time: got stuck, needs a look', failed: 'Last time: could not finish, needs a look', stopped: 'Last time: you stopped it', 'tried-again': 'Broke at the start, is tried again by itself' }
const BY_STATUS: Record<string, string> = { done: 'Last time: done', failed: ENDED.failed!, unsure: 'Last time: not sure, needs a look', stopped: 'Last time: stopped before the end' }

/** `outcome` comes with the newer server. Without it only what is certain is said. `needs`: worth a look. */
export function lastRun(job: { status: string; outcome?: string | null } | null): { text: string; needs: boolean } | null {
  if (!job) return null
  const text = (job.outcome && ENDED[job.outcome]) || BY_STATUS[job.status] || (job.status === 'waiting' ? 'Running now: waits for an answer' : 'Running now')
  return { text, needs: text.endsWith('needs a look') || job.status === 'waiting' }
}

/** The next times of a rule, up to its last day, worked out as the server does it. Empty while the form is not complete. */
export function nextTimes(rule: Rule, after: Date, lastDay = '', many = 3): Date[] {
  if (rule.every === 'happening' || !/^\d\d:\d\d$/.test(rule.time) || (rule.every === 'once' && !/^\d{4}-\d\d-\d\d$/.test(rule.on))) return []
  const out: Date[] = []
  for (let at: Date | null = nextTime(rule, after); at && out.length < many && (lastDay === '' || indiaDate(at.getTime()) <= lastDay); at = nextTime(rule, at)) out.push(at)
  return out
}
