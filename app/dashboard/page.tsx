'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { useAuth } from '@/hooks/useAuth'
import { isAdminRole } from '@/lib/roles'
import AdminDashboard from '@/components/dashboard/AdminDashboard'
import EmployeeDashboard from '@/components/dashboard/EmployeeDashboard'
import { MetricTileSkeleton } from '@/components/dashboard/DashboardSection'

// Mirrors the dashboard's own layout (header, metric row, two panels) so the
// swap from this skeleton to the real page does not move things around.
function LoadingSkeleton() {
  return (
    <div className="min-h-screen bg-background-primary p-4 sm:p-6 md:p-8">
      {/* No mx-auto: the Forgie dock can open while this is showing, and a
          centred block would slide sideways (layout shift). */}
      <div className="max-w-7xl space-y-6">
        <div>
          <div className="shimmer h-3 w-28 rounded mb-2" />
          <div className="shimmer h-8 w-48 max-w-[60vw] rounded" />
        </div>
        <div>
          <div className="shimmer h-4 w-24 rounded mb-3" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            {[1, 2, 3, 4].map(i => (
              <MetricTileSkeleton key={i} />
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
          <div className="shimmer h-72 rounded-2xl lg:col-span-3" />
          <div className="shimmer h-72 rounded-2xl lg:col-span-2" />
        </div>
      </div>
    </div>
  )
}

export default function DashboardPage() {
  const { user, loading } = useAuth()
  const router = useRouter()

  useEffect(() => {
    if (!loading && user === null) {
      router.push('/login')
    }
  }, [loading, user, router])

  if (loading) return <LoadingSkeleton />
  if (user === null) return null

  if (isAdminRole(user.role)) {
    return <AdminDashboard user={user} />
  }

  return <EmployeeDashboard user={user} />
}
