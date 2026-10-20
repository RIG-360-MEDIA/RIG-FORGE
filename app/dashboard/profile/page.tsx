'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'

import { useAuth } from '@/hooks/useAuth'
import { isAdminRole } from '@/lib/roles'
import type { ApiResponse } from '@/lib/types'
import type { ProfileResponse } from '@/app/api/users/me/profile/route'
import GoogleConnectCard from '@/components/assistant/GoogleConnectCard'
import PersonalEmailCard from '@/components/profile/PersonalEmailCard'

// ─── Day labels ────────────────────────────────────────────────────────────

const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

// ─── Status badge color ────────────────────────────────────────────────────

function projectStatusClass(status: string): string {
  switch (status) {
    case 'ACTIVE':    return 'text-accent-ink border-status-success'
    // Orange text was 2.1:1 at 11px; the orange stays on the border.
    case 'ON_HOLD':   return 'text-text-secondary border-status-warning'
    case 'COMPLETED': return 'text-accent-ink border-accent'
    default:          return 'text-text-muted border-border-default'
  }
}

// ─── Initials avatar ───────────────────────────────────────────────────────

function getInitials(name: string): string {
  return name
    .split(' ')
    .map((p) => p[0] ?? '')
    .slice(0, 2)
    .join('')
    .toUpperCase()
}

// ─── Date formatting ───────────────────────────────────────────────────────

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

function formatMemberSince(date: Date | string): string {
  return new Date(date).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  })
}

// ─── Skeleton ──────────────────────────────────────────────────────────────

function SkeletonCard({ rows = 3 }: { rows?: number }) {
  return (
    <div className={CARD + ' space-y-3'} aria-busy="true">
      <div className="h-3 w-24 bg-background-tertiary forge-shimmer rounded" />
      <div className="h-4 w-40 bg-background-tertiary forge-shimmer rounded mb-2" />
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-3 bg-background-tertiary forge-shimmer rounded"
          style={{ width: `${70 + (i % 3) * 10}%` }}
        />
      ))}
    </div>
  )
}

// ─── Page ──────────────────────────────────────────────────────────────────

export default function ProfilePage() {
  const router = useRouter()
  const { user, loading: authLoading } = useAuth()

  const [profileData, setProfileData] = useState<ProfileResponse | null>(null)
  const [profileLoading, setProfileLoading] = useState(true)
  const [profileError, setProfileError] = useState<string | null>(null)

  // Daily log state
  const [todayLogText, setTodayLogText] = useState('')
  const [todayLogNotes, setTodayLogNotes] = useState('')
  const [logSaving, setLogSaving] = useState(false)
  const [logSuccess, setLogSuccess] = useState(false)
  const [logError, setLogError] = useState<string | null>(null)

  // Password form state
  const [showPasswordForm, setShowPasswordForm] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [pwSaving, setPwSaving] = useState(false)
  const [pwSuccess, setPwSuccess] = useState(false)
  const [pwError, setPwError] = useState<string | null>(null)


  // (Legacy admin-redirect removed — admins now also use this page for
  // integrations + password changes. Employee-specific sections below
  // self-hide for admins via role checks.)

  // ── Fetch profile data ────────────────────────────────────────────────

  const fetchProfile = useCallback(async () => {
    setProfileLoading(true)
    setProfileError(null)
    try {
      const res = await fetch('/api/users/me/profile', { credentials: 'include' })
      const json = (await res.json()) as ApiResponse<ProfileResponse>
      if (!res.ok || !json.data) {
        setProfileError(json.error ?? 'Failed to load profile')
        return
      }
      setProfileData(json.data)
    } catch {
      setProfileError('Failed to load profile')
    } finally {
      setProfileLoading(false)
    }
  }, [])

  // ── Fetch today's existing log ────────────────────────────────────────

  const fetchTodayLog = useCallback(async () => {
    try {
      const res = await fetch('/api/daily-log', { credentials: 'include' })
      const json = (await res.json()) as ApiResponse<{
        workSummary: string
        notes: string | null
      } | null>
      if (res.ok && json.data) {
        setTodayLogText(json.data.workSummary)
        setTodayLogNotes(json.data.notes ?? '')
      }
    } catch {
      // Non-critical — leave fields empty
    }
  }, [])

  useEffect(() => {
    if (!authLoading && user) {
      void fetchProfile()
      void fetchTodayLog()
    }
  }, [authLoading, user, fetchProfile, fetchTodayLog])

  // ── Save today's log ──────────────────────────────────────────────────

  async function handleSaveLog() {
    if (!todayLogText.trim()) return
    setLogSaving(true)
    setLogError(null)
    setLogSuccess(false)
    try {
      const res = await fetch('/api/daily-log', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workSummary: todayLogText,
          notes: todayLogNotes || null,
        }),
      })
      const json = (await res.json()) as ApiResponse<unknown>
      if (!res.ok) {
        setLogError(json.error ?? 'Failed to save log')
        return
      }
      setLogSuccess(true)
      void fetchProfile()
    } catch {
      setLogError('Failed to save log')
    } finally {
      setLogSaving(false)
    }
  }

  // ── Change password ───────────────────────────────────────────────────

  async function handleChangePassword() {
    setPwError(null)
    setPwSuccess(false)

    if (newPassword.length < 8) {
      setPwError('New password must be at least 8 characters')
      return
    }
    if (newPassword !== confirmPassword) {
      setPwError('Passwords do not match')
      return
    }

    setPwSaving(true)
    try {
      const res = await fetch('/api/users/me/password', {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      const json = (await res.json()) as ApiResponse<{ success: boolean }>
      if (!res.ok) {
        setPwError(json.error ?? 'Failed to update password')
        return
      }
      setPwSuccess(true)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch {
      setPwError('Failed to update password')
    } finally {
      setPwSaving(false)
    }
  }

  // ── Loading / error states ────────────────────────────────────────────

  // Skeletons only for the first load. Refetches (after saving a log or the
  // personal email) used to swap the whole page for skeletons, which wiped the
  // "Saved" confirmation and flashed every card.
  if (authLoading || (profileLoading && !profileData)) {
    return (
      <div className="max-w-2xl mx-auto py-8 px-4 space-y-4">
        {/* Forgie integrations render immediately — don't make the user
            wait for the profile fetch to see the Google connect card. */}
        <GoogleConnectCard />
        {/* After the card: as first child it took space-y margin off the card and shifted it. */}
        <h1 className="sr-only">Profile</h1>
        <SkeletonCard rows={4} />
        <SkeletonCard rows={3} />
        <SkeletonCard rows={5} />
      </div>
    )
  }

  if (profileError) {
    return (
      <div className="max-w-2xl mx-auto py-8 px-4 space-y-4">
        <GoogleConnectCard />
        {/* After the card: as first child it took space-y margin off the card and shifted it. */}
        <h1 className="sr-only">Profile</h1>
        <div role="alert" className="bg-surface-raised border border-status-danger/40 rounded-2xl p-6 text-center">
          <p className="text-sm text-text-primary">Your profile could not be loaded: {profileError}</p>
          <button
            type="button"
            onClick={() => void fetchProfile()}
            className="mt-4 font-mono text-xs border border-border-default px-4 py-2 text-text-muted hover:border-accent hover:text-accent-ink transition-colors"
          >
            RETRY
          </button>
        </div>
      </div>
    )
  }

  if (!profileData) {
    // Admin or other case where profile data didn't load but auth is fine.
    // Show just the integrations card so the user isn't stuck on a blank page.
    return (
      <div className="max-w-2xl mx-auto py-8 px-4 space-y-4">
        <GoogleConnectCard />
        {/* After the card: as first child it took space-y margin off the card and shifted it. */}
        <h1 className="sr-only">Profile</h1>
      </div>
    )
  }

  const {
    user: profileUser,
    personalEmail,
    projects,
    activityThisWeek,
    dailyLogsThisWeek,
  } = profileData

  const activeDays = activityThisWeek.filter((d) => d.wasActive).length

  return (
    <div className="max-w-2xl mx-auto py-8 px-4 space-y-4">

      {/* ── Forgie integrations ──────────────────────────────────────── */}
      <GoogleConnectCard />

      {/* ── Header card ──────────────────────────────────────────────── */}
      <section className={CARD}>
        <div className="flex items-start gap-5">
          {/* Avatar */}
          <div
            className="w-16 h-16 rounded-full bg-accent/20 border border-accent/40 flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            <span className="font-mono text-xl font-bold text-accent-ink">
              {getInitials(profileUser.name)}
            </span>
          </div>

          {/* Info */}
          <div className="flex-1 min-w-0">
            <p className={LABEL}>Profile</p>
            <h1 className="mt-1 text-xl font-semibold text-text-primary truncate">
              {profileUser.name}
            </h1>
            <p className="text-sm text-text-secondary mt-0.5 truncate">
              {profileUser.email}
            </p>

            <div className="flex items-center gap-3 mt-3 flex-wrap">
              {/* Role badge */}
              <span className="font-mono text-[11px] tracking-[0.12em] border border-border-default rounded px-2 py-0.5 text-text-secondary">
                {profileUser.role.replace('_', ' ')}
              </span>

              {/* Status */}
              <span className="flex items-center gap-1.5 font-mono text-[11px] tracking-[0.12em]">
                <span
                  className={[
                    'inline-block w-1.5 h-1.5 rounded-full',
                    profileUser.currentStatus === 'WORKING'
                      ? 'bg-status-success'
                      : 'bg-text-muted',
                  ].join(' ')}
                  aria-hidden="true"
                />
                {profileUser.currentStatus === 'WORKING' ? (
                  <span className="text-accent-ink">WORKING</span>
                ) : (
                  <span className="text-text-secondary">NOT WORKING</span>
                )}
              </span>

              <span className="text-xs text-text-muted">
                Member since {formatMemberSince(profileUser.createdAt)}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* ── Personal Contact ─────────────────────────────────────────── */}
      <section className={CARD}>
        <SectionHeader
          label="Contact"
          title={<label htmlFor="personal-email">Personal email</label>}
        />

        <PersonalEmailCard initial={personalEmail} onSaved={() => void fetchProfile()} />

        <p className="text-[13px] leading-relaxed text-text-secondary mt-3">
          If you sometimes email the team from a personal address, add it here so
          those messages show up under Workspace → Mail “Work”. Not shown to teammates.
        </p>
      </section>

      {/* ── Activity This Week ────────────────────────────────────────── */}
      <section className={CARD}>
        <SectionHeader
          label="This week"
          title="Activity"
          aside={
            <span className="text-sm text-text-secondary">
              <span className="font-semibold text-text-primary tabular-nums">{activeDays}</span> of{' '}
              <span className="tabular-nums">{activityThisWeek.length}</span> days active
            </span>
          }
        />
        <div className="flex items-end gap-3">
          {activityThisWeek.map((entry, i) => (
            <div key={entry.date} className="flex flex-col items-center gap-1.5">
              <span
                className={[
                  'w-5 h-5 rounded-full border',
                  entry.wasActive
                    ? 'bg-status-success border-status-success'
                    : 'bg-transparent border-border-strong',
                ].join(' ')}
                role="img"
                aria-label={`${DAY_LABELS[i] ?? ''}: ${entry.wasActive ? 'active' : 'inactive'}`}
              />
              <span className="font-mono text-[11px] text-text-muted" aria-hidden="true">
                {DAY_LABELS[i] ?? ''}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* ── My Projects ──────────────────────────────────────────────── */}
      <section className={CARD}>
        <SectionHeader
          label="Projects"
          title="My projects"
          aside={
            projects.length > 0 ? (
              <span className="text-sm font-semibold text-text-primary tabular-nums">{projects.length}</span>
            ) : undefined
          }
        />
        {projects.length === 0 ? (
          <p className="text-sm text-text-secondary">
            You haven&apos;t been assigned to any projects yet. Projects you join will be listed here.
          </p>
        ) : (
          <ul className="divide-y divide-border-default -my-1">
            {projects.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                <Link
                  href={`/dashboard/projects/${p.id}`}
                  className="min-w-0 text-sm font-medium text-text-primary hover:text-accent-ink transition-colors truncate max-lg:py-2.5"
                >
                  {p.name}
                </Link>
                <div className="flex items-center gap-2 shrink-0">
                  {p.isLead && (
                    <span className="font-mono text-[11px] tracking-[0.12em] rounded text-accent-ink bg-accent/15 px-1.5 py-0.5">
                      LEAD
                    </span>
                  )}
                  <span
                    className={[
                      'font-mono text-[11px] tracking-[0.12em] rounded border px-1.5 py-0.5',
                      projectStatusClass(p.status),
                    ].join(' ')}
                  >
                    {p.status.replace('_', ' ')}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ── Daily Logs This Week ──────────────────────────────────────── */}
      <section className={CARD}>
        <SectionHeader
          label="Daily log"
          title="This week"
          aside={
            dailyLogsThisWeek.length > 0 ? (
              <span className="text-sm text-text-secondary">
                <span className="font-semibold text-text-primary tabular-nums">{dailyLogsThisWeek.length}</span>{' '}
                {dailyLogsThisWeek.length === 1 ? 'entry' : 'entries'}
              </span>
            ) : undefined
          }
        />

        {dailyLogsThisWeek.length === 0 ? (
          <p className="text-sm text-text-secondary mb-5">
            No logs this week yet. What you save below shows up here.
          </p>
        ) : (
          <ul className="space-y-3 mb-5">
            {dailyLogsThisWeek.map((log) => (
              <li key={log.date} className="rounded-lg bg-surface-highlight border border-border-default px-3.5 py-2.5">
                <p className="font-mono text-[11px] tracking-[0.12em] uppercase text-text-muted mb-1">
                  {formatDate(log.date)}
                </p>
                <p className="text-sm leading-relaxed text-text-primary whitespace-pre-wrap">{log.workSummary}</p>
                {log.notes && (
                  <p className="text-[13px] leading-relaxed text-text-secondary mt-1 whitespace-pre-wrap">{log.notes}</p>
                )}
              </li>
            ))}
          </ul>
        )}

        {/* Write today's log */}
        <div className="border-t border-border-default pt-5">
          <label htmlFor="today-log" className="block text-sm font-semibold text-text-primary mb-2">
            Write today&apos;s log
          </label>
          <textarea
            id="today-log"
            value={todayLogText}
            onChange={(e) => setTodayLogText(e.target.value)}
            placeholder="What did you work on today?"
            rows={3}
            className={FIELD + ' resize-none'}
          />
          <textarea
            aria-label="Notes for today (optional)"
            value={todayLogNotes}
            onChange={(e) => setTodayLogNotes(e.target.value)}
            placeholder="Any notes? (optional)"
            rows={2}
            className={FIELD + ' mt-2 resize-none'}
          />
          <div className="flex items-center gap-3 mt-3">
            <button
              type="button"
              onClick={() => void handleSaveLog()}
              disabled={logSaving || !todayLogText.trim()}
              className={PRIMARY_BTN}
            >
              {logSaving ? 'SAVING…' : 'SAVE LOG'}
            </button>
            {logSuccess && (
              <span role="status" className="font-mono text-[11px] text-accent-ink tracking-[0.12em]">
                ✓ SAVED
              </span>
            )}
            {logError && (
              <span role="alert" className="text-xs text-status-danger">{logError}</span>
            )}
          </div>
        </div>
      </section>

      {/* ── Change Password ───────────────────────────────────────────── */}
      <section className={CARD}>
        <p className={LABEL}>Security</p>
        <h2 className="mt-1">
          <button
            type="button"
            onClick={() => {
              setShowPasswordForm((prev) => !prev)
              setPwError(null)
              setPwSuccess(false)
            }}
            aria-expanded={showPasswordForm}
            aria-controls="profile-password-form"
            className="inline-flex items-center gap-1.5 text-base font-semibold text-text-primary hover:text-accent-ink transition-colors max-lg:min-h-10"
          >
            <ChevronRight
              className={['h-4 w-4 transition-transform duration-150', showPasswordForm ? 'rotate-90' : ''].join(' ')}
              aria-hidden="true"
            />
            Change password
          </button>
        </h2>

        {showPasswordForm && (
          <div id="profile-password-form" className="mt-4 space-y-3">
            <div>
              <label htmlFor="profile-current-password" className={FIELD_LABEL}>
                CURRENT PASSWORD
              </label>
              <input
                id="profile-current-password"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
                className={FIELD}
              />
            </div>

            <div>
              <label htmlFor="profile-new-password" className={FIELD_LABEL}>
                NEW PASSWORD
                <span className="text-text-muted ml-2 normal-case tracking-normal">(min 8 characters)</span>
              </label>
              <input
                id="profile-new-password"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                className={FIELD}
              />
            </div>

            <div>
              <label htmlFor="profile-confirm-password" className={FIELD_LABEL}>
                CONFIRM NEW PASSWORD
              </label>
              <input
                id="profile-confirm-password"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                className={FIELD}
              />
            </div>

            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => void handleChangePassword()}
                disabled={pwSaving}
                className={PRIMARY_BTN}
              >
                {pwSaving ? 'UPDATING…' : 'UPDATE PASSWORD'}
              </button>
              {pwSuccess && (
                <span role="status" className="font-mono text-[11px] text-accent-ink tracking-[0.12em]">
                  ✓ UPDATED
                </span>
              )}
              {pwError && (
                <span role="alert" className="text-xs text-status-danger">{pwError}</span>
              )}
            </div>
          </div>
        )}
      </section>

    </div>
  )
}

// ─── Section chrome ──────────────────────────────────────────────────────────
// Every section is its own raised card with a small mono label above a real
// title, so the page reads as distinct blocks instead of one grey column.

const CARD = 'bg-surface-raised border border-border-default rounded-2xl p-6'
const LABEL = 'font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted'
const FIELD_LABEL = 'font-mono text-[11px] text-text-secondary tracking-[0.12em] block mb-1.5'
const FIELD =
  'w-full bg-background-primary border border-border-default rounded-lg text-sm text-text-primary placeholder:text-text-muted p-3 focus:border-accent transition-colors'
const PRIMARY_BTN =
  'font-mono text-xs tracking-[0.12em] rounded-lg px-4 py-2 max-lg:min-h-10 bg-accent text-accent-on hover:bg-accent-hover transition-colors disabled:opacity-40 disabled:cursor-not-allowed'

function SectionHeader({
  label,
  title,
  aside,
}: {
  label: string
  title: React.ReactNode
  aside?: React.ReactNode
}) {
  return (
    <div className="flex items-end justify-between gap-3 mb-4">
      <div className="min-w-0">
        <p className={LABEL}>{label}</p>
        <h2 className="mt-1 text-base font-semibold text-text-primary">{title}</h2>
      </div>
      {aside && <div className="shrink-0">{aside}</div>}
    </div>
  )
}
