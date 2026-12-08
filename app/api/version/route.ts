import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

// GET /api/version: the commit this server runs (public, no data). The
// post-deploy workflow waits until production reports the merged commit, then
// runs its checks against it.
export function GET() {
  const commit = (process.env.RENDER_GIT_COMMIT ?? process.env.GIT_COMMIT ?? '').slice(0, 40) || null
  return NextResponse.json({ commit }, { headers: { 'Cache-Control': 'no-store' } })
}
