/**
 * The fixed questions, by number. The engine picks a number and a few filters;
 * everything else (who is asking, what they may see, the counting) is the app's.
 * The numbers are shared with services/forge-memory/forge_memory/door/facts.py.
 */
import { z } from 'zod'

import { calendar, mail, realGoogle, type Google } from './q-google'
import { people } from './q-people'
import { payments } from './q-money'
import { project, projects } from './q-projects'
import { tasks, tickets } from './q-work'
import type { Viewer } from './rights'
import type { Facts } from './types'

export const PROJECT_CARDS = 7

const words = z.object({
  text: z.string().max(4000),
  unknown: z.array(z.string().max(60)).max(20).default([]),
  mine: z.boolean().default(false),
}).strict()
const priority = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional()
const period = z.enum(['today', 'tomorrow', 'week', 'month']).optional()

const ARGS = {
  1: words.extend({ status: z.enum(['ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED']).optional(), priority }),
  2: words,
  3: words.extend({ status: z.enum(['TODO', 'IN_PROGRESS', 'DONE', 'OPEN']).optional(), priority, late: z.boolean().optional(), due: period, done: period }),
  4: words.extend({ status: z.enum(['OPEN', 'ACCEPTED', 'COMPLETED', 'CANCELLED', 'PENDING']).optional() }),
  5: words.extend({ working: z.boolean().optional() }),
  6: words,
  8: words.extend({ due: period }),
  9: words.extend({ status: z.enum(['UNREAD']).optional() }),
} as const
export type QuestionNumber = keyof typeof ARGS

/** Null: there is no such question, or its filters are not right. */
export async function askFixed(viewer: Viewer, number: number, given: unknown, now: Date, google: Google = realGoogle): Promise<Facts | null> {
  if (!(number in ARGS)) return null
  const shape = ARGS[number as QuestionNumber]
  const args = shape.safeParse(given)
  if (!args.success) return null
  const asked = args.data as never
  switch (number as QuestionNumber) {
    case 1: return projects(viewer, asked)
    case 2: return project(viewer, asked, now)
    case 3: return tasks(viewer, asked, now)
    case 4: return tickets(viewer, asked)
    case 5: return people(viewer, asked)
    case 6: return payments(viewer, asked)
    case 8: return calendar(viewer, asked, now, google)
    case 9: return mail(viewer, asked, google)
  }
}
