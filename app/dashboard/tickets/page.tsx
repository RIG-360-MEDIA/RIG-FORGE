'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'
import { useAuthStore } from '@/store/authStore'
import { userCan } from '@/lib/permissions'
import TicketCard from '@/components/tickets/TicketCard'
import RaiseTicketModal from '@/components/tickets/RaiseTicketModal'
import { Info } from 'lucide-react'

type TabType = 'OPEN' | 'ACCEPTED' | 'COMPLETED'

interface Ticket {
  id: string; title: string; description: string; status: string
  projectName: string; raisedByName: string; raisedById: string
  helperName: string | null; helperId: string | null; createdAt: string
  commentCount?: number; hasResponse?: boolean
}

type AdminScope = 'ALL' | 'MINE'

// ─── Admin ticket list (all tickets) ─────────────────────────────────────────

function AdminTickets() {
  const { user } = useAuthStore()
  const [tab, setTab]           = useState<TabType>('OPEN')
  const [scope, setScope]       = useState<AdminScope>('ALL')
  const [tickets, setTickets]   = useState<Ticket[]>([])
  const [fetching, setFetching] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [showRaise, setShowRaise] = useState(false)
  const [search, setSearch]     = useState('')

  // Ignore responses from superseded requests (fast tab switching on a slow network)
  const reqId = useRef(0)

  const fetchTickets = useCallback(async () => {
    const id = ++reqId.current
    setFetching(true)
    try {
      const qs = new URLSearchParams({ status: tab })
      if (scope === 'MINE') qs.set('mine', '1')
      const res  = await fetch(`/api/tickets?${qs.toString()}`, { credentials: 'include' })
      const json = await res.json() as { data: Ticket[] | null }
      if (id !== reqId.current) return
      if (!res.ok) throw new Error('load failed')
      setTickets(json.data ?? [])
      setLoadError(false)
    } catch {
      if (id !== reqId.current) return
      setTickets([])
      setLoadError(true)
    } finally {
      if (id === reqId.current) setFetching(false)
    }
  }, [tab, scope])

  useEffect(() => { void fetchTickets() }, [fetchTickets])

  const filtered = tickets.filter((t) =>
    search === '' || t.title.toLowerCase().includes(search.toLowerCase())
  )

  const tabs: { key: TabType; label: string }[] = [
    { key: 'OPEN',      label: 'Open'      },
    { key: 'ACCEPTED',  label: 'Accepted'  },
    { key: 'COMPLETED', label: 'Completed' },
  ]

  if (!user) return null

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center justify-between gap-3 mb-6">
          <div>
            <p className="type-meta text-accent-ink mb-1">{user.role}</p>
            <h1 className="type-h3">Tickets</h1>
          </div>
          <button
            type="button"
            onClick={() => setShowRaise(true)}
            className="h-9 max-lg:h-10 px-4 shrink-0 whitespace-nowrap bg-accent text-accent-on font-mono text-xs rounded-card hover:opacity-90 transition-opacity"
          >
            + Raise Ticket
          </button>
        </div>

        <div className="flex flex-col sm:flex-row gap-2 mb-2">
          {/* Scope: All tickets vs. only the ones I raised */}
          <div className="flex gap-1 sm:w-64 shrink-0 bg-background-tertiary border border-border-default rounded-card p-1" role="group" aria-label="Whose tickets">
            {(['ALL', 'MINE'] as AdminScope[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setScope(s)}
                aria-pressed={scope === s}
                className={[
                  'flex-1 h-8 max-lg:h-10 font-mono text-xs rounded transition-colors',
                  scope === s
                    ? 'bg-surface-raised text-text-primary font-semibold shadow-sm'
                    : 'text-text-secondary hover:text-text-primary',
                ].join(' ')}
              >
                {s === 'ALL' ? 'All tickets' : 'My tickets'}
              </button>
            ))}
          </div>

          <div className="flex flex-1 gap-1 bg-background-tertiary border border-border-default rounded-card p-1" role="group" aria-label="Ticket status">
            {tabs.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                aria-pressed={tab === key}
                className={[
                  'flex-1 h-8 max-lg:h-10 font-mono text-xs rounded transition-colors',
                  tab === key
                    ? 'bg-surface-raised text-text-primary font-semibold shadow-sm'
                    : 'text-text-secondary hover:text-text-primary',
                ].join(' ')}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-5">
          <input
            type="search"
            aria-label="Search tickets by title"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tickets..."
            className="w-full h-9 max-lg:h-10 bg-background-tertiary border border-border-default rounded-card px-3 font-mono text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent"
          />
        </div>

        {fetching ? (
          <div className="space-y-3" aria-busy="true">
            {[1, 2, 3].map((i) => (
              <div key={i} className="shimmer h-24 rounded-card" />
            ))}
          </div>
        ) : loadError ? (
          <div className="bg-surface-raised border border-border-default rounded-card p-8 text-center" role="alert">
            <p className="text-[13px] text-text-secondary mb-3">Could not load tickets. Check your connection and try again.</p>
            <button
              type="button"
              onClick={() => void fetchTickets()}
              className="h-8 max-lg:h-10 px-4 bg-background-tertiary border border-border-default rounded-card font-mono text-xs text-text-secondary hover:text-text-primary transition-colors"
            >
              Try again
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-surface-raised border border-border-default rounded-card p-8 text-center">
            <p className="text-[13px] text-text-secondary">
              {scope === 'MINE'
                ? `You have no ${tab.toLowerCase()} tickets${search ? ' matching your search' : ''}.`
                : `No ${tab.toLowerCase()} tickets${search ? ' matching your search' : ''}.`}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted" aria-live="polite">
              {tabs.find((x) => x.key === tab)?.label} · <span className="tabular-nums text-text-secondary">{filtered.length}</span> {filtered.length === 1 ? 'ticket' : 'tickets'}
            </p>
            {filtered.map((t) => (
              <TicketCard key={t.id} ticket={t} currentUserId={user.id} />
            ))}
          </div>
        )}
      </div>

      {showRaise && (
        <RaiseTicketModal
          userRole={user.role}
          onClose={() => setShowRaise(false)}
          onCreated={() => void fetchTickets()}
        />
      )}
    </div>
  )
}

// ─── Employee view — raise only + own tickets ─────────────────────────────────

function EmployeeTickets() {
  const { user } = useAuthStore()
  const [tab, setTab]           = useState<TabType>('OPEN')
  const [tickets, setTickets]   = useState<Ticket[]>([])
  const [fetching, setFetching] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [showRaise, setShowRaise] = useState(false)

  // Ignore responses from superseded requests (fast tab switching on a slow network)
  const reqId = useRef(0)

  const fetchTickets = useCallback(async () => {
    const id = ++reqId.current
    setFetching(true)
    try {
      // API now filters by raisedById for employees automatically
      const res  = await fetch(`/api/tickets?status=${tab}`, { credentials: 'include' })
      const json = await res.json() as { data: Ticket[] | null }
      if (id !== reqId.current) return
      if (!res.ok) throw new Error('load failed')
      setTickets(json.data ?? [])
      setLoadError(false)
    } catch {
      if (id !== reqId.current) return
      setTickets([])
      setLoadError(true)
    } finally {
      if (id === reqId.current) setFetching(false)
    }
  }, [tab])

  useEffect(() => { void fetchTickets() }, [fetchTickets])

  const tabs: { key: TabType; label: string }[] = [
    { key: 'OPEN',      label: 'Open'      },
    { key: 'ACCEPTED',  label: 'In Progress' },
    { key: 'COMPLETED', label: 'Resolved'  },
  ]

  if (!user) return null

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="max-w-3xl mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 mb-6">
          <div>
            <h1 className="type-h3">My Tickets</h1>
            <p className="text-[13px] text-text-secondary mt-1">
              Tickets you&apos;ve raised or been assigned to help with
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowRaise(true)}
            className="h-9 max-lg:h-10 px-4 shrink-0 whitespace-nowrap bg-accent text-accent-on font-mono text-xs rounded-card hover:opacity-90 transition-opacity"
          >
            + Raise Ticket
          </button>
        </div>

        {/* Info banner */}
        <div className="mb-5 flex items-start gap-3 bg-surface-highlight border border-border-default rounded-card px-4 py-3">
          <Info className="w-4 h-4 text-accent-ink mt-0.5 shrink-0" aria-hidden="true" />
          <p className="text-[13px] text-text-secondary leading-relaxed">
            Need help with something? Raise a ticket and an admin will pick it up. You can track your tickets here.
          </p>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 mb-5 bg-background-tertiary border border-border-default rounded-card p-1" role="group" aria-label="Ticket status">
          {tabs.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              aria-pressed={tab === key}
              className={[
                'flex-1 h-8 max-lg:h-10 font-mono text-xs rounded transition-colors',
                tab === key
                  ? 'bg-surface-raised text-text-primary font-semibold shadow-sm'
                  : 'text-text-secondary hover:text-text-primary',
              ].join(' ')}
            >
              {label}
            </button>
          ))}
        </div>

        {/* List */}
        {fetching ? (
          <div className="space-y-3" aria-busy="true">
            {[1, 2, 3].map((i) => (
              <div key={i} className="shimmer h-24 rounded-card" />
            ))}
          </div>
        ) : loadError ? (
          <div className="bg-surface-raised border border-border-default rounded-card p-8 text-center" role="alert">
            <p className="text-[13px] text-text-secondary mb-3">Could not load tickets. Check your connection and try again.</p>
            <button
              type="button"
              onClick={() => void fetchTickets()}
              className="h-8 max-lg:h-10 px-4 bg-background-tertiary border border-border-default rounded-card font-mono text-xs text-text-secondary hover:text-text-primary transition-colors"
            >
              Try again
            </button>
          </div>
        ) : tickets.length === 0 ? (
          <div className="bg-surface-raised border border-border-default rounded-card p-10 text-center">
            <p className="text-[13px] text-text-secondary mb-3">
              {tab === 'OPEN'      ? 'No open tickets. Tickets you raise appear here until someone picks them up.' :
               tab === 'ACCEPTED'  ? 'No tickets in progress.' :
                                     'No resolved tickets.'}
            </p>
            {tab === 'OPEN' && (
              <button
                type="button"
                onClick={() => setShowRaise(true)}
                className="h-8 max-lg:h-10 px-4 bg-accent text-accent-on font-mono text-xs rounded-card hover:opacity-90 transition-opacity"
              >
                Raise a Ticket
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted" aria-live="polite">
              {tabs.find((x) => x.key === tab)?.label} · <span className="tabular-nums text-text-secondary">{tickets.length}</span> {tickets.length === 1 ? 'ticket' : 'tickets'}
            </p>
            {tickets.map((t) => (
              <TicketCard key={t.id} ticket={t} currentUserId={user.id} />
            ))}
          </div>
        )}
      </div>

      {showRaise && (
        <RaiseTicketModal
          userRole={user.role}
          onClose={() => setShowRaise(false)}
          onCreated={() => void fetchTickets()}
        />
      )}
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function TicketsPage() {
  const router = useRouter()
  const { loading } = useAuth()
  const { user }    = useAuthStore()

  useEffect(() => {
    if (!loading && !user) router.push('/login')
  }, [loading, user, router])

  if (loading || !user) return null

  return userCan(user, 'tickets.manage') ? <AdminTickets /> : <EmployeeTickets />
}
