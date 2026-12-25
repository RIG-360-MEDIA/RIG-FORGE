/**
 * Which company gets which product features.
 *
 * RIG Forge serves two different businesses from one app: RIG 360 (a media
 * company) and Trijya Design Studio (architects). The architecture practice
 * tools were built for Trijya and must not appear for RIG 360: project fees
 * and payments, fee proposals, and the planned Task List with its trade
 * categories and ready-made templates. (Files, Bylaws and Central are already
 * limited to the company with the NAS, see lib/nas/client.ts.)
 *
 * Kept free of server-only imports so middleware (Edge runtime), API routes
 * and the /api/auth/me response can all use it. The companies with the
 * architecture tools come from ARCHITECTURE_ORG_IDS (comma-separated),
 * default "trijya".
 */

export const ORG_FEATURES = ['payments', 'proposals', 'taskPlanning', 'approvals'] as const
export const ORG_FEATURES = ['payments', 'proposals', 'taskPlanning', 'drawings'] as const
export type OrgFeature = (typeof ORG_FEATURES)[number]

function architectureOrgs(): string[] {
  return (process.env.ARCHITECTURE_ORG_IDS ?? 'trijya')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

/** The features a company has. Tokens from before multi-tenancy carry no company: they are rig360. */
export function featuresForOrg(organizationId: string | null | undefined): OrgFeature[] {
  const org = organizationId || 'rig360'
  return architectureOrgs().includes(org) ? [...ORG_FEATURES] : []
}

export function orgHasFeature(organizationId: string | null | undefined, feature: OrgFeature): boolean {
  return featuresForOrg(organizationId).includes(feature)
}

/**
 * API paths that belong to a feature. Middleware refuses them (403) for a
 * company without it, so every route under them is closed in one place and a
 * new route added there is closed too. Task categories stay readable (the
 * Tasks tab lists them, empty for a company without categories); only
 * creating or changing them is part of task planning.
 */
export function featureForApiPath(pathname: string, method: string): OrgFeature | null {
  if (/^\/api\/projects\/[^/]+\/payments(\/|$)/.test(pathname)) return 'payments'
  if (/^\/api\/projects\/[^/]+\/approvals(\/|$)/.test(pathname)) return 'approvals'
  if (/^\/api\/projects\/[^/]+\/drawings(\/|$)/.test(pathname)) return 'drawings'
  if (pathname === '/api/proposals' || pathname.startsWith('/api/proposals/') || pathname === '/api/proposal-settings') return 'proposals'
  if (pathname === '/api/task-templates' || pathname.startsWith('/api/task-templates/')) return 'taskPlanning'
  if (/^\/api\/projects\/[^/]+\/apply-template$/.test(pathname)) return 'taskPlanning'
  if ((pathname === '/api/task-categories' || pathname.startsWith('/api/task-categories/')) && method !== 'GET') return 'taskPlanning'
  return null
}

/** Pages that belong to a feature; a company without it is sent to its projects. */
export function featureForPage(pathname: string): OrgFeature | null {
  if (pathname === '/dashboard/projects/templates' || pathname.startsWith('/dashboard/projects/templates/')) return 'taskPlanning'
  if (pathname.startsWith('/print/proposals/')) return 'proposals'
  return null
}
