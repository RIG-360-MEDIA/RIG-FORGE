'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MessageSquare } from 'lucide-react'

import MessageInput, { type SendOpts } from '@/components/thread/MessageInput'
import MessageRow   from '@/components/thread/MessageRow'
import Button from '@/components/ui/Button'
import { useAuthStore } from '@/store/authStore'
import { isAdminRole } from '@/lib/roles'
import type { LocalMessage, MessageResponse, ThreadType } from '@/components/thread/types'

// ─── Props ────────────────────────────────────────────────────────────────────

interface ThreadPanelProps {
  threadType:  ThreadType
  entityId:    string
  projectId:   string
  maxHeight?:  string
  /** Heading shown above the thread. */
  title?:      string
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function dayKey(date: Date): string {
  const d = new Date(date as unknown as string)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function formatDayLabel(date: Date): string {
  return new Date(date as unknown as string)
    .toLocaleDateString('en-US', { weekday: 'short', day: '2-digit', month: 'short' })
    .toUpperCase()
}

// ─── Shimmer ─────────────────────────────────────────────────────────────────

function ShimmerRow() {
  return (
    <div className="flex gap-3 py-2">
      <div className="w-6 h-6 shrink-0 rounded-full forge-shimmer bg-background-tertiary" />
      <div className="flex-1 space-y-2 pt-0.5">
        <div className="h-2.5 w-1/3 forge-shimmer bg-background-tertiary" />
        <div className="h-2.5 w-3/4 forge-shimmer bg-background-tertiary" />
      </div>
    </div>
  )
}

// ─── Row list item ────────────────────────────────────────────────────────────

type RowItem =
  | { kind: 'divider'; label: string; key: string }
  | { kind: 'message'; message: LocalMessage; key: string }

type ThreadPage = { items?: MessageResponse[]; messages?: MessageResponse[]; nextCursor?: string | null }

// ─── Component ───────────────────────────────────────────────────────────────

/**
 * A task (or project) discussion. It does its own fetching: hooks/useThread
 * expects { threadId, messages } but /api/threads/task/[id] returns
 * { items, nextCursor }, so the hook crashed this panel ("messages is not
 * iterable"). Both shapes are accepted here. Edit / delete are not offered:
 * /api/threads/messages/[id], which the hook calls for them, does not exist.
 */
export default function ThreadPanel({
  threadType,
  entityId,
  maxHeight = '400px',
  title = 'Discussion',
}: ThreadPanelProps) {
  const { user } = useAuthStore()
  const isAdmin       = user?.role ? isAdminRole(user.role) : false
  const currentUserId = user?.id ?? ''

  const [messages, setMessages]   = useState<LocalMessage[]>([])
  const [loading, setLoading]     = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const path = `/api/threads/${threadType}/${entityId}`

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [])

  const load = useCallback(async (cursor?: string) => {
    if (!cursor) setLoading(true)
    setLoadError(null)
    try {
      const qs = `limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
      const res = await fetch(`${path}?${qs}`, { credentials: 'include' })
      const json = (await res.json()) as { data?: ThreadPage; error?: string }
      if (!res.ok || !json.data) {
        setLoadError(json.error ?? 'Could not load the discussion.')
        return
      }
      const page = json.data.items ?? json.data.messages ?? []
      setMessages((prev) => (cursor ? [...prev, ...page] : page))
      setNextCursor(json.data.nextCursor ?? null)
      setTimeout(scrollToBottom, 30)
    } catch {
      setLoadError('Network error loading the discussion.')
    } finally {
      setLoading(false)
    }
  }, [path, scrollToBottom])

  useEffect(() => { void load() }, [load])

  async function sendMessage(content: string, opts?: SendOpts) {
    setSendError(null)
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ content, ...opts }),
      })
      const json = (await res.json()) as { data?: MessageResponse; error?: string }
      if (!res.ok || !json.data) {
        setSendError(json.error ?? 'Message not sent. Try again.')
        return
      }
      const sent = json.data
      setMessages((prev) => [...prev, sent])
      setTimeout(scrollToBottom, 30)
    } catch {
      setSendError('Network error. Message not sent.')
    }
  }

  // Build flat list with date-divider rows injected
  const rows = useMemo<RowItem[]>(() => {
    const result: RowItem[] = []
    let lastDay = ''
    for (const msg of messages) {
      const dk = dayKey(msg.createdAt)
      if (dk !== lastDay) {
        result.push({ kind: 'divider', label: formatDayLabel(msg.createdAt), key: `div-${dk}` })
        lastDay = dk
      }
      result.push({ kind: 'message', message: msg, key: msg.id })
    }
    return result
  }, [messages])

  return (
    <div className="flex flex-col rounded border border-border-default bg-surface-raised min-w-0">
      {/* ── Header ─────────────────────────────────────────────────── */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border-default">
        <MessageSquare className="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
        <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-secondary">{title}</span>
        <span className="rounded-full bg-background-secondary px-1.5 font-mono text-[11px] tabular-nums text-text-secondary">
          {loading ? '…' : messages.length}
        </span>
      </div>

      {/* ── Messages area ──────────────────────────────────────────── */}
      <div ref={scrollRef} className="overflow-y-auto px-3" style={{ maxHeight }} role="log" aria-label={title}>
        {loading ? (
          <div className="space-y-1 py-2">
            <ShimmerRow />
            <ShimmerRow />
          </div>
        ) : loadError ? (
          <p role="alert" className="py-4 text-sm text-text-primary">
            {loadError}{' '}
            <button type="button" onClick={() => void load()} className="underline">Retry</button>
          </p>
        ) : messages.length === 0 ? (
          <p className="py-4 text-sm text-text-secondary">
            No comments yet. Ask a question or post progress on this task below.
          </p>
        ) : (
          <div className="py-1">
            {rows.map((row) => {
              if (row.kind === 'divider') {
                return (
                  <div key={row.key} className="flex items-center gap-3 my-2" aria-hidden="true">
                    <span className="h-px flex-1 bg-border-default" />
                    <span className="font-mono text-[11px] text-text-muted">{row.label}</span>
                    <span className="h-px flex-1 bg-border-default" />
                  </div>
                )
              }
              return (
                <MessageRow
                  key={row.key}
                  message={row.message}
                  currentUserId={currentUserId}
                  isAdmin={isAdmin}
                />
              )
            })}
            {nextCursor && (
              <div className="text-center my-3">
                <Button onClick={() => void load(nextCursor)} variant="subtle" size="sm">
                  LOAD MORE
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Input ──────────────────────────────────────────────────── */}
      <div className="border-t border-border-default px-3 py-3">
        {sendError && (
          <p role="alert" className="mb-2 text-sm text-text-primary">
            <span className="text-status-danger" aria-hidden="true">●</span> {sendError}
          </p>
        )}
        <MessageInput onSend={sendMessage} />
      </div>
    </div>
  )
}
