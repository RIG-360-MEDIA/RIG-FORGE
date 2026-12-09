/**
 * POST /api/cron/approvals-reminders — daily (forgie-crons, 9:45am IST).
 *
 * For every company with the approvals feature: an approved permit or NOC
 * nearing the end of its validity (90, 30, 7 days, and the day itself), or an
 * open one whose next step is past its date, notifies the project lead and
 * the company's admins once (ProjectApproval.lastReminder holds the last key
 * sent, so re-runs and missed days never send the same reminder twice).
 */
import { type NextRequest } from 'next/server'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { sendApprovalReminders } from '@/lib/approvals/reminders'
import { forEachActiveOrg, isCronAuthorized } from '@/lib/cron'
import { orgHasFeature } from '@/lib/org-features'

export async function POST(request: NextRequest) {
  if (!isCronAuthorized(request)) return errorResponse('Unauthorized', 401)
  const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z')
  const results = await forEachActiveOrg(async (org) => (orgHasFeature(org.id, 'approvals') ? sendApprovalReminders(today) : { skipped: 'no approvals feature' }))
  return successResponse({ ranAt: new Date().toISOString(), results })
}
