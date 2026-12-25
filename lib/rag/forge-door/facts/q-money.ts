/** Fixed question 6: fees and payments, only when everybody who reads is an admin of a firm that has them. */
import { prisma } from '@/lib/db'
import { formatInr } from '@/lib/payment-types'
import { loadPaymentsSummary } from '@/lib/payments'

import type { Viewer } from './rights'
import { isFacts, scopeOf, type Asked } from './scope'
import { MOST_ROWS, nothing, type Facts } from './types'
import { clean, many, projectLink } from './words'

type Money = Record<'payable' | 'received' | 'tds' | 'outstanding' | 'overdue', number>

/** Paise in, rupees written the app's way. */
const line = (m: Money): string =>
  `fee with GST ${formatInr(m.payable)}, received ${formatInr(m.received)}${m.tds ? `, TDS ${formatInr(m.tds)}` : ''}, still to come ${formatInr(m.outstanding)}, of it overdue ${formatInr(m.overdue)}`

export async function payments(viewer: Viewer, asked: Asked): Promise<Facts> {
  if (!viewer.payments) return nothing('payments', 'Payments are shown only to admins, and in a group only when everybody in it is one.')
  const scope = await scopeOf(viewer, asked, 'payments')
  if (isFacts(scope)) return scope
  const planned = await prisma.project.findMany({
    where: { AND: [viewer.projects, { paymentPlan: { isNot: null } }, ...(scope.project ? [{ id: scope.project.id }] : [])] },
    orderBy: { name: 'asc' },
    select: { id: true, name: true },
  })
  // The app's own sums, so the chat and the payments tab can never disagree.
  const all = await Promise.all(planned.map(async (p) => {
    const { totals, phases } = await loadPaymentsSummary(p.id)
    return { ...p, money: { payable: totals.payable, received: totals.received, tds: totals.tds, outstanding: totals.outstanding, overdue: phases.filter((ph) => ph.overdue).reduce((s, ph) => s + ph.balance, 0) } }
  }))
  const sum = (key: keyof Money): number => all.reduce((s, p) => s + p.money[key], 0)
  const total: Money = { payable: sum('payable'), received: sum('received'), tds: sum('tds'), outstanding: sum('outstanding'), overdue: sum('overdue') }
  return {
    from: 'payments',
    total: all.length,
    title: all.length === 0
      ? `No fee plan is entered${scope.project ? ` for ${scope.project.name}` : ''}.`
      : `${many(all.length, 'project')} with a fee plan${scope.project ? ` (${scope.project.name})` : ''}: ${line(total)}.`,
    rows: all.slice(0, MOST_ROWS).map((p) => ({ text: `${clean(p.name)}: ${line(p.money)}`, link: projectLink(p.id) })),
  }
}
