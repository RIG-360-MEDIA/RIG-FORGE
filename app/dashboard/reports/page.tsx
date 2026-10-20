'use client'

import { useEffect, useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'

import { useAuth } from '@/hooks/useAuth'
import { userCan } from '@/lib/permissions'
import { MultiSelect, type MultiSelectOption } from '@/components/ui/MultiSelect'
import { SectionHeader, Tag, monoLabel } from '@/components/reports/ReportParts'
import type { WeeklyReportSummary, ApiResponse, DailyLogEntry } from '@/lib/types'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmtDate(d: Date | string) {
  return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
function today() { return new Date().toISOString().split('T')[0] }
function nDaysAgo(n: number) {
  const d = new Date(); d.setDate(d.getDate() - n)
  return d.toISOString().split('T')[0]
}

// ─── Report type config ───────────────────────────────────────────────────────

const REPORT_TYPES = [
  {
    id: 'PROJECT' as const,
    label: 'Project Report',
    description: 'Task progress, completion rates & member contributions per project',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 7a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 11h8M8 15h5" />
      </svg>
    ),
  },
  {
    id: 'EMPLOYEE' as const,
    label: 'Employee Report',
    description: 'Activity, tasks completed & daily logs per team member',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
  },
  {
    id: 'WEEKLY' as const,
    label: 'Weekly Snapshot',
    description: 'Company-wide overview of the previous calendar week',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
    ),
  },
]

const TYPE_NAME: Record<string, string> = {
  PROJECT:  'Project',
  EMPLOYEE: 'Employee',
  WEEKLY:   'Weekly',
}

// ─── Generator Form ───────────────────────────────────────────────────────────

interface ProjectOption  { id: string; name: string; status: string }
interface EmployeeOption { id: string; name: string; email: string }

function GeneratorForm({ onGenerated }: { onGenerated: () => void }) {
  const [type, setType]           = useState<'PROJECT' | 'EMPLOYEE' | 'WEEKLY'>('PROJECT')
  const [dateFrom, setDateFrom]   = useState(nDaysAgo(30))
  const [dateTo, setDateTo]       = useState(today())
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [projects,  setProjects]  = useState<ProjectOption[]>([])
  const [employees, setEmployees] = useState<EmployeeOption[]>([])
  const [loadingOptions, setLoadingOptions] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [error, setError]         = useState<string | null>(null)
  const [success, setSuccess]     = useState(false)

  useEffect(() => {
    setLoadingOptions(true)
    Promise.all([
      // FIX: removed status=ALL — just fetch without status filter to get all projects
      fetch('/api/projects?limit=100', { credentials: 'include' })
        .then((r) => r.json())
        .then((j: { data?: { items?: ProjectOption[] } }) => setProjects(j.data?.items ?? []))
        .catch(() => {}),

      fetch('/api/users?limit=100', { credentials: 'include' })
        .then((r) => r.json())
        .then((j: { data?: { items?: EmployeeOption[] } }) => setEmployees(j.data?.items ?? []))
        .catch(() => {}),
    ]).finally(() => setLoadingOptions(false))
  }, [])

  // reset selection when type changes
  useEffect(() => { setSelectedIds([]); setError(null) }, [type])

  const options: MultiSelectOption[] =
    type === 'PROJECT'
      ? projects.map((p) => ({ id: p.id, label: p.name, sub: p.status }))
      : type === 'EMPLOYEE'
        ? employees.map((e) => ({ id: e.id, label: e.name, sub: e.email }))
        : []

  async function handleGenerate() {
    setError(null); setSuccess(false)
    if (type !== 'WEEKLY' && selectedIds.length === 0) {
      setError(`Please select at least one ${type === 'PROJECT' ? 'project' : 'employee'}`)
      return
    }
    setGenerating(true)
    try {
      const res = await fetch('/api/reports/generate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, dateFrom, dateTo, filterIds: selectedIds }),
      })
      const json = await res.json() as { error?: string }
      if (!res.ok) { setError(json.error ?? 'Failed to generate'); return }
      setSuccess(true)
      setSelectedIds([])
      setTimeout(() => setSuccess(false), 3000)
      onGenerated()
    } catch { setError('Network error — please try again') }
    finally { setGenerating(false) }
  }

  return (
    <section className="bg-surface-raised border border-border-default rounded-2xl shadow-sm mb-10">
      {/* Header */}
      <div className="px-6 py-5 border-b border-border-default">
        <p className={monoLabel}>Generate</p>
        <h2 className="mt-1 text-[17px] font-semibold text-text-primary">New report</h2>
        <p className="text-sm text-text-secondary mt-1">Choose a type, set filters, and save a snapshot to your history.</p>
      </div>

      <div className="px-6 py-5 space-y-6">
        {/* ── Type selector cards ────────────────────────────────────────────── */}
        <div>
          <p className={`${monoLabel} mb-3`}>Report type</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {REPORT_TYPES.map((t) => {
              const active = type === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setType(t.id)}
                  aria-pressed={active}
                  className={`text-left p-4 rounded-xl border-2 transition-colors duration-150 ${
                    active
                      ? 'border-accent bg-accent/10 shadow-sm'
                      : 'border-border-default bg-surface-raised hover:border-border-strong hover:bg-surface-highlight'
                  }`}
                >
                  <div className={`inline-flex p-1.5 rounded-lg mb-2.5 ${active ? 'bg-accent/25 text-accent-ink' : 'bg-surface-highlight text-text-secondary'}`}>
                    {t.icon}
                  </div>
                  <p className="text-sm font-semibold mb-0.5 text-text-primary">{t.label}</p>
                  <p className="text-xs text-text-secondary leading-snug">{t.description}</p>
                </button>
              )
            })}
          </div>
        </div>

        {/* ── Date range ─────────────────────────────────────────────────────── */}
        {type !== 'WEEKLY' && (
          <div>
            <p className={`${monoLabel} mb-3`}>Date range</p>
            <div className="flex gap-4 flex-wrap">
              <div className="flex-1 min-w-[150px]">
                <label htmlFor="report-date-from" className="text-xs text-text-secondary block mb-1.5 font-medium">From</label>
                <input
                  id="report-date-from"
                  type="date"
                  value={dateFrom}
                  max={dateTo}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="w-full border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary bg-surface-raised focus:outline-none focus:ring-2 focus:ring-accent focus:border-transparent transition-shadow [color-scheme:light] dark:[color-scheme:dark]"
                />
              </div>
              <div className="flex-1 min-w-[150px]">
                <label htmlFor="report-date-to" className="text-xs text-text-secondary block mb-1.5 font-medium">To</label>
                <input
                  id="report-date-to"
                  type="date"
                  value={dateTo}
                  min={dateFrom}
                  max={today()}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary bg-surface-raised focus:outline-none focus:ring-2 focus:ring-accent focus:border-transparent transition-shadow [color-scheme:light] dark:[color-scheme:dark]"
                />
              </div>
            </div>
          </div>
        )}

        {/* ── Multi-select ───────────────────────────────────────────────────── */}
        {type !== 'WEEKLY' && (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <p className={monoLabel}>
                {type === 'PROJECT' ? 'Projects' : 'Employees'}
              </p>
              {selectedIds.length > 0 && (
                <Tag tone="active"><span className="tabular-nums">{selectedIds.length}</span>&nbsp;selected</Tag>
              )}
            </div>
            {loadingOptions ? (
              <div className="h-10 bg-surface-highlight rounded-lg animate-pulse" />
            ) : (
              <MultiSelect
                options={options}
                selected={selectedIds}
                onChange={setSelectedIds}
                placeholder={type === 'PROJECT' ? 'Select projects…' : 'Select employees…'}
              />
            )}
          </div>
        )}

        {/* ── Footer: error / success / button ──────────────────────────────── */}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => void handleGenerate()}
            disabled={generating}
            className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition duration-150 ${
              generating
                ? 'bg-surface-mid text-text-muted cursor-not-allowed'
                : 'bg-accent text-accent-on hover:bg-accent-hover active:bg-accent-pressed active:scale-95 shadow-sm'
            }`}
          >
            {generating ? (
              <>
                <span className="w-4 h-4 border-2 border-border-strong border-t-transparent rounded-full animate-spin" />
                Generating…
              </>
            ) : (
              <>
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                Generate Report
              </>
            )}
          </button>

          {error && (
            <div role="alert" className="flex items-center gap-1.5 text-sm text-red-600">
              <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              {error}
            </div>
          )}

          {success && (
            <div role="status" className="flex items-center gap-1.5 text-sm text-accent-ink font-medium">
              <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              Report generated and saved!
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

// ─── Report List ──────────────────────────────────────────────────────────────

function ReportList({ refreshKey }: { refreshKey: number }) {
  const [reports, setReports]       = useState<WeeklyReportSummary[]>([])
  const [loading, setLoading]       = useState(true)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [confirmId, setConfirmId]   = useState<string | null>(null)
  const [error, setError]           = useState<string | null>(null)
  const [search, setSearch]         = useState('')
  const [filterType, setFilterType] = useState<string>('ALL')

  // A refresh after generating keeps the current list on screen instead of flashing the spinner
  const fetchReports = useCallback(async (silent: boolean) => {
    if (!silent) setLoading(true)
    try {
      const res  = await fetch('/api/reports', { credentials: 'include' })
      const body = await res.json() as { data: WeeklyReportSummary[] }
      setReports(body.data ?? [])
    } catch { setError('Failed to load reports') }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { void fetchReports(refreshKey > 0) }, [fetchReports, refreshKey])

  async function handleDelete(id: string) {
    setDeletingId(id)
    try {
      const res = await fetch(`/api/reports/${id}`, { method: 'DELETE', credentials: 'include' })
      if (!res.ok) throw new Error('delete failed')
      setReports((prev) => prev.filter((r) => r.id !== id))
    } catch { setError('Failed to delete report') }
    finally { setDeletingId(null); setConfirmId(null) }
  }

  const filtered = reports.filter((r) => {
    const matchType   = filterType === 'ALL' || r.reportType === filterType
    const matchSearch = !search || (r.label ?? '').toLowerCase().includes(search.toLowerCase())
    return matchType && matchSearch
  })

  if (loading) return (
    <div className="flex justify-center items-center py-20">
      <div className="w-7 h-7 border-2 border-border-default border-t-accent-ink rounded-full animate-spin" />
    </div>
  )

  if (error) return (
    <div className="flex items-center gap-2 text-sm text-red-600 py-4">
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01" /></svg>
      {error}
    </div>
  )

  return (
    <div>
      {/* Toolbar */}
      {reports.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 mb-4">
          {/* Search */}
          <div className="relative flex-1 min-w-[180px]">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M11 19a8 8 0 100-16 8 8 0 000 16z" />
            </svg>
            <input
              type="text"
              aria-label="Search reports"
              placeholder="Search reports…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 max-lg:min-h-10 border border-border-default rounded-lg text-sm text-text-primary bg-surface-raised focus:outline-none focus:ring-2 focus:ring-accent focus:border-transparent"
            />
          </div>

          {/* Type filter */}
          <div role="group" aria-label="Filter by report type" className="flex items-center gap-1 bg-surface-highlight rounded-lg p-1">
            {['ALL', 'PROJECT', 'EMPLOYEE', 'WEEKLY'].map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setFilterType(t)}
                aria-pressed={filterType === t}
                className={`px-3 py-1.5 max-lg:min-h-10 text-xs font-medium rounded-md transition-colors ${
                  filterType === t
                    ? 'bg-surface-raised text-text-primary shadow-sm'
                    : 'text-text-muted hover:text-text-secondary'
                }`}
              >
                {t === 'ALL' ? 'All' : t === 'PROJECT' ? 'Projects' : t === 'EMPLOYEE' ? 'Employees' : 'Weekly'}
              </button>
            ))}
          </div>

          <span className="text-xs text-text-secondary tabular-nums shrink-0" aria-live="polite">{filtered.length} report{filtered.length !== 1 ? 's' : ''}</span>
        </div>
      )}

      {/* Empty states */}
      {reports.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <div className="w-14 h-14 rounded-2xl bg-surface-highlight flex items-center justify-center mb-4">
            <svg className="w-7 h-7 text-text-muted" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
          </div>
          <p className="text-sm font-semibold text-text-primary mb-1">No reports yet</p>
          <p className="text-sm text-text-secondary max-w-xs">Generate your first report using the form above to start building your report history.</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <p className="text-sm text-text-secondary">No reports match your search or type filter.</p>
          <button type="button" onClick={() => { setSearch(''); setFilterType('ALL') }} className="mt-2 text-sm font-medium text-text-secondary underline hover:text-text-primary max-lg:min-h-10">
            Clear filters
          </button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((r) => {
            const typeCfg    = REPORT_TYPES.find((t) => t.id === r.reportType)
            const isConf     = confirmId === r.id

            return (
              <div
                key={r.id}
                className="group bg-surface-raised border border-border-default rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 hover:shadow-sm transition-shadow duration-150"
              >
                {/* Left: icon + info */}
                <div className="flex items-center gap-4 min-w-0 flex-1 max-sm:basis-full">
                  <div className="shrink-0 w-9 h-9 rounded-lg flex items-center justify-center bg-surface-highlight border border-border-subtle text-text-secondary">
                    {typeCfg?.icon ?? (
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 17v-2m3 2v-4m3 4v-6" />
                      </svg>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-text-primary truncate leading-snug">
                      {r.label ?? `Report · ${fmtDate(r.weekStart)} – ${fmtDate(r.weekEnd)}`}
                    </p>
                    <div className="flex items-center gap-2 mt-1">
                      <Tag>{TYPE_NAME[r.reportType] ?? r.reportType}</Tag>
                      <span className="text-xs text-text-secondary">Generated <span className="tabular-nums">{fmtDate(r.generatedAt)}</span></span>
                    </div>
                  </div>
                </div>

                {/* Right: actions */}
                <div className="flex items-center gap-2 shrink-0 max-sm:w-full max-sm:justify-end">
                  {isConf ? (
                    <div role="group" aria-label="Confirm delete" className="flex items-center gap-1.5 bg-red-50 border border-red-200 rounded-lg px-3 py-1.5">
                      <span className="text-xs text-red-700 font-medium">Delete this report?</span>
                      <button
                        type="button"
                        onClick={() => void handleDelete(r.id)}
                        disabled={deletingId === r.id}
                        className="text-xs font-semibold text-white bg-red-600 hover:bg-red-700 px-2.5 py-1 max-lg:min-h-10 max-lg:px-3.5 rounded-md disabled:opacity-50 transition-colors"
                      >
                        {deletingId === r.id ? '…' : 'Delete'}
                      </button>
                      <button type="button" onClick={() => setConfirmId(null)} className="text-xs text-red-700 hover:text-red-800 px-1.5 py-1 max-lg:min-h-10 max-lg:px-3">
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <>
                      <Link
                        href={`/dashboard/reports/${r.id}`}
                        className="flex items-center gap-1 px-3.5 py-1.5 max-lg:min-h-10 text-xs font-semibold text-text-secondary bg-surface-highlight hover:bg-surface-mid rounded-lg transition-colors"
                      >
                        View<span className="sr-only">: {r.label ?? `Report ${fmtDate(r.weekStart)} – ${fmtDate(r.weekEnd)}`}</span>
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                        </svg>
                      </Link>
                      <button
                        type="button"
                        onClick={() => setConfirmId(r.id)}
                        className="p-1.5 max-lg:p-3 text-text-muted hover:text-red-500 hover:bg-red-50 rounded-lg transition opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                        title="Delete report"
                        aria-label="Delete report"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    </>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ─── Employee weekly note ─────────────────────────────────────────────────────

const MAX_NOTE_LENGTH = 2000

function WeeklyNoteSection() {
  const [entry, setEntry]     = useState<DailyLogEntry | null>(null)
  const [loading, setLoading] = useState(true)
  const [draft, setDraft]     = useState('')
  const [saving, setSaving]   = useState(false)
  const [editing, setEditing] = useState(false)
  const [error, setError]     = useState<string | null>(null)

  const thisWeekFriday = (() => {
    const now = new Date()
    const day = now.getDay()
    const diff = day <= 5 ? 5 - day : 6
    const fri = new Date(now)
    fri.setDate(now.getDate() + diff)
    return fri.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
  })()

  useEffect(() => {
    const now = new Date()
    const day = now.getDay()
    const diff = day <= 5 ? 5 - day : 6
    const fri = new Date(now)
    fri.setDate(now.getDate() + diff)
    fri.setHours(0, 0, 0, 0)
    fetch(`/api/daily-log/me?date=${fri.toISOString()}`, { credentials: 'include' })
      .then((r) => r.json())
      .then((j: ApiResponse<DailyLogEntry>) => {
        if (j.data) { setEntry(j.data); setDraft(j.data.workSummary) }
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  async function handleSave() {
    setSaving(true); setError(null)
    const now = new Date()
    const day = now.getDay()
    const diff = day <= 5 ? 5 - day : 6
    const fri = new Date(now)
    fri.setDate(now.getDate() + diff)
    fri.setHours(0, 0, 0, 0)
    try {
      const res = await fetch('/api/daily-log', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: fri.toISOString(), workSummary: draft }),
      })
      const j = await res.json() as ApiResponse<DailyLogEntry>
      if (!res.ok) { setError((j as { error: string }).error ?? 'Failed to save'); return }
      setEntry(j.data!); setEditing(false)
    } catch { setError('Network error') }
    finally { setSaving(false) }
  }

  if (loading) return (
    <div className="flex items-center justify-center min-h-[50vh]">
      <div className="w-7 h-7 border-2 border-border-default border-t-accent-ink rounded-full animate-spin" />
    </div>
  )

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      <p className={monoLabel}>Week ending {thisWeekFriday}</p>
      <h1 className="mt-1 mb-6 text-3xl font-semibold tracking-tight text-text-primary">Weekly Summary</h1>
      <div className="bg-surface-raised border border-border-default rounded-xl p-6 shadow-sm">
        {!editing && entry ? (
          <>
            <p className="text-[15px] leading-relaxed text-text-primary whitespace-pre-wrap">{entry.workSummary}</p>
            <button type="button" onClick={() => setEditing(true)} className="mt-4 text-xs text-accent-ink hover:underline underline-offset-4 font-semibold max-lg:min-h-10">Edit</button>
          </>
        ) : (
          <>
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value.slice(0, MAX_NOTE_LENGTH))}
              rows={6}
              aria-label="Weekly summary"
              placeholder="Summarise what you worked on this week…"
              className="w-full border border-border-default rounded-lg px-3 py-2 text-sm text-text-primary bg-surface-raised resize-none focus:outline-none focus:ring-2 focus:ring-accent"
            />
            <div className="flex items-center justify-between mt-2">
              <span className="text-xs text-text-muted tabular-nums">{draft.length}/{MAX_NOTE_LENGTH}</span>
              <div className="flex gap-2">
                {editing && <button type="button" onClick={() => setEditing(false)} className="text-xs text-text-muted hover:text-text-secondary max-lg:min-h-10 max-lg:px-2">Cancel</button>}
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving || draft.trim().length === 0}
                  className="px-4 py-1.5 max-lg:min-h-10 bg-accent text-accent-on text-xs font-semibold rounded-lg hover:bg-accent-hover transition-colors disabled:opacity-50"
                >
                  {saving ? 'Saving…' : 'Save'}
                </button>
              </div>
            </div>
            {error && <p role="alert" className="text-xs text-red-600 mt-2">{error}</p>}
          </>
        )}
      </div>
    </div>
  )
}

// ─── Admin section ────────────────────────────────────────────────────────────

function AdminReportsSection() {
  const [listKey, setListKey] = useState(0)

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      {/* Page header */}
      <div className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight text-text-primary">Reports</h1>
        <p className="text-sm text-text-secondary mt-1">Generate and manage project &amp; employee reports for any date range.</p>
      </div>

      <GeneratorForm onGenerated={() => setListKey((k) => k + 1)} />

      <section>
        <SectionHeader label="History" title="Saved reports" />
        <ReportList refreshKey={listKey} />
      </section>
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function ReportsPage() {
  const router = useRouter()
  const { user, loading } = useAuth()

  useEffect(() => {
    if (!loading && !user) router.replace('/login')
  }, [user, loading, router])

  if (loading || !user) return (
    <div className="flex items-center justify-center min-h-screen">
      <div className="w-8 h-8 border-2 border-border-default border-t-accent-ink rounded-full animate-spin" />
    </div>
  )

  if (userCan(user, 'reports.view')) return <AdminReportsSection />
  return <WeeklyNoteSection />
}
