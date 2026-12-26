import { calendarFile } from '@/lib/coworkers/calendar-file'
import { reminders } from '@/lib/coworkers/reminders'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** One reminder of this person as a file for the calendar of their phone or PC. A phone opens it only under its right kind. */
export const GET = route(async (c, _body, { id = '' }) => {
  const r = (await c.db.tx((q) => reminders(q, c.who))).find((x) => x.id === id)
  if (!r) return refused('not-found', 404)
  const text = calendarFile(r, new Date(), `${c.origins[0]}/dashboard/coworkers?reminders=1`)
  if (!text) return refused('all-in-the-past')
  return new Response(text, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'attachment; filename="reminder.ics"', 'x-content-type-options': 'nosniff' } })
})
