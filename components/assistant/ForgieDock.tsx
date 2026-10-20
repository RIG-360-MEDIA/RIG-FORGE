'use client'

import { useAuthStore } from '@/store/authStore'
import ForgieChat from './ForgieChat'

/**
 * Desktop-only persistent Forgie pane. Always docked to the right edge as a
 * fixed-width column in the dashboard's flex layout — never an overlay, never
 * closeable. Below the `xl` (1280px) breakpoint it's hidden and the mobile
 * overlay (ChatPanel) takes over.
 *
 * Gated on the same condition as the topbar's Ask Forgie button so the pane
 * only appears for approved, signed-in users.
 */
export default function ForgieDock() {
  const { user } = useAuthStore()
  if (user?.mustChangePassword) return null

  // Signed-out visitors never reach the dashboard (middleware redirects), so
  // a null user here means "still loading". Reserve the column from the first
  // paint so the page doesn't narrow (a layout shift) when the chat mounts.
  return (
    <aside
      aria-label="Forgie chat"
      aria-busy={!user || undefined}
      className="hidden xl:flex w-[380px] flex-shrink-0 sticky top-0 h-screen flex-col border-l border-border-default bg-surface-raised"
    >
      {user && <ForgieChat />}
    </aside>
  )
}
