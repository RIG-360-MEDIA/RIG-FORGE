'use client'

import { useEffect, useRef, useState } from 'react'
import { CircleAlert } from 'lucide-react'

import { useAssistantStore } from '@/store/assistantStore'
import { useAuthStore } from '@/store/authStore'
import { useBranding } from '@/lib/use-branding'
import Message from './Message'
import Composer from './Composer'
import HistoryView from './HistoryView'

interface ForgieChatProps {
  /** Render the header "X" button. Used by the mobile overlay; the desktop dock is persistent. */
  showClose?: boolean
  /** Called when the "X" button is pressed (only relevant when showClose is true). */
  onClose?: () => void
}

/**
 * Forgie's chat experience — header, chat/history body, and composer.
 * Position-agnostic: fills whatever parent holds it (the persistent dock on
 * desktop, the slide-in overlay on mobile). All streaming/send logic lives here.
 */
export default function ForgieChat({ showClose = false, onClose }: ForgieChatProps) {
  const {
    view,
    conversationId,
    messages,
    isSending,
    error,
    appendUser,
    beginAssistant,
    appendDelta,
    finalizeAssistant,
    setSending,
    setError,
    setView,
    setConversationId,
    reset,
  } = useAssistantStore()

  const { user } = useAuthStore()
  const [input, setInput] = useState('')
  // True when a failed send put the user's text back in the composer.
  const [draftRestored, setDraftRestored] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  // Auto-scroll to bottom when messages change
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [messages.length, isSending])

  async function handleSend() {
    const content = input.trim()
    if (!content || isSending) return

    setInput('')
    appendUser(content)
    setSending(true)
    setError(null)
    setDraftRestored(false)

    // On failure, hand the message back so it can be sent again in one tap.
    const restoreDraft = () => {
      setInput((cur) => (cur.trim() ? cur : content))
      setDraftRestored(true)
    }

    // Create the assistant message up front so we can stream into it
    const assistantId = beginAssistant()

    try {
      const res = await fetch('/api/assistant/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ conversationId, content }),
      })

      if (!res.ok) {
        // Non-streaming error path (auth, validation, etc.)
        let errBody: { error?: string } | null = null
        try {
          errBody = (await res.json()) as { error?: string }
        } catch { /* ignore */ }
        setError(errBody?.error ?? `Forgie returned HTTP ${res.status}.`)
        restoreDraft()
        finalizeAssistant(assistantId, { content: '', fallback: true })
        return
      }

      // NDJSON streaming path
      if (!res.body) {
        setError('No response stream received.')
        restoreDraft()
        return
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let finalMeta: Record<string, unknown> | null = null

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        // Process any complete lines
        let newlineIdx = buffer.indexOf('\n')
        while (newlineIdx >= 0) {
          const line = buffer.slice(0, newlineIdx).trim()
          buffer = buffer.slice(newlineIdx + 1)
          newlineIdx = buffer.indexOf('\n')
          if (!line) continue

          try {
            const frame = JSON.parse(line) as Record<string, unknown>
            if (frame.type === 'start' && typeof frame.conversationId === 'string') {
              if (!conversationId) setConversationId(frame.conversationId)
            } else if (frame.type === 'text' && typeof frame.delta === 'string') {
              appendDelta(assistantId, frame.delta)
            } else if (frame.type === 'done') {
              finalMeta = frame
            } else if (frame.type === 'error' && typeof frame.error === 'string') {
              setError(frame.error)
              restoreDraft()
            }
          } catch {
            // Malformed line — skip
          }
        }
      }

      // Finalize with the done frame's metadata
      if (finalMeta) {
        const rawActions = (finalMeta.pendingActions ?? []) as Array<{
          actionId: string
          action: string
          args: Record<string, unknown>
          token?: string
          label: string
        }>
        const pendingActions = rawActions.map((a) => ({
          ...a,
          status: 'pending' as const,
        }))
        finalizeAssistant(assistantId, {
          provider: (finalMeta.provider ?? null) as string | null,
          cached: Boolean(finalMeta.cached),
          fallback: Boolean(finalMeta.fallback),
          pendingActions: pendingActions.length > 0 ? pendingActions : undefined,
        })
      }
    } catch {
      setError('Network error. Check your connection and try again.')
      restoreDraft()
      finalizeAssistant(assistantId, { fallback: true })
    } finally {
      setSending(false)
    }
  }

  const firstName = user?.name?.split(' ')[0] ?? 'there'

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border-default shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-full bg-[#1A1A1A] text-white dark:bg-[#EDEDEA] dark:text-[#1A1A1A] flex items-center justify-center text-xs font-bold" aria-hidden="true">
            F
          </div>
          <div className="flex flex-col">
            <span className="font-mono text-xs tracking-widest text-text-primary">FORGIE</span>
            <span className="font-mono text-[11px] text-text-muted">
              {isSending ? 'thinking...' : 'AI assistant'}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setView(view === 'history' ? 'chat' : 'history')}
            title={view === 'history' ? 'Back to chat' : 'Conversation history'}
            className={[
              'p-1.5 max-xl:p-3 rounded-full transition-colors',
              view === 'history' ? 'bg-text-primary/10 text-text-primary' : 'hover:bg-text-primary/[0.06] text-text-secondary',
            ].join(' ')}
            aria-label="Conversation history"
            aria-pressed={view === 'history'}
          >
            <HistoryIcon />
          </button>
          <button
            type="button"
            onClick={reset}
            title="New conversation"
            className="p-1.5 max-xl:p-3 rounded-full hover:bg-text-primary/[0.06] transition-colors text-text-secondary"
            aria-label="Start new conversation"
          >
            <NewChatIcon />
          </button>
          {showClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close"
              className="p-1.5 max-xl:p-3 rounded-full hover:bg-text-primary/[0.06] transition-colors text-text-secondary"
              aria-label="Close Forgie"
            >
              <CloseIcon />
            </button>
          )}
        </div>
      </div>

      {/* Body — chat or history */}
      {view === 'history' ? (
        <HistoryView />
      ) : (
        <>
          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto px-4 py-4 space-y-4 bg-background-secondary"
          >
            {messages.length === 0 ? (
              <EmptyState firstName={firstName} onPick={setInput} />
            ) : (
              messages.map((m, i) => (
                <Message
                  key={m.id}
                  msg={m}
                  conversationId={conversationId}
                  streaming={isSending && i === messages.length - 1 && m.role === 'assistant'}
                />
              ))
            )}

            {error && (
              <div role="alert" className="rounded-xl border border-status-danger/40 bg-surface-raised px-4 py-3">
                <p className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-text-secondary">
                  <CircleAlert className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
                  Forgie couldn&apos;t answer
                </p>
                <p className="mt-1.5 text-sm text-text-primary leading-relaxed">{error}</p>
                {draftRestored && (
                  <p className="mt-1 text-[13px] text-text-secondary">
                    Your message is back in the box below. Send it again when ready.
                  </p>
                )}
              </div>
            )}
          </div>

          <Composer
            value={input}
            onChange={setInput}
            onSubmit={handleSend}
            disabled={isSending}
          />
        </>
      )}
    </div>
  )
}

// ─── Atoms ───────────────────────────────────────────────────────────────────

function EmptyState({ firstName, onPick }: { firstName: string; onPick: (text: string) => void }) {
  const { appNameUpper } = useBranding()
  const examples = [
    "What's due this week?",
    "Who's on Childsafe?",
    "Show me my open tickets",
  ]

  return (
    <div className="flex flex-col items-start gap-4 py-1">
      <p className="text-[15px] text-text-primary leading-relaxed">
        Hi {firstName}. I&apos;m Forgie — {appNameUpper}&apos;s resident know-it-all
        (in the technical sense, hopefully).
      </p>
      <p className="text-[15px] text-text-secondary leading-relaxed">
        I track every project, task, and ticket on the platform. I can also
        summarize status and call out the team&apos;s slow movers. Diplomatically.
      </p>
      <div className="flex flex-col gap-1.5 w-full pt-1">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">Try asking</p>
        {examples.map((ex) => (
          <ExampleChip key={ex} text={ex} onPick={onPick} />
        ))}
      </div>
    </div>
  )
}

// Tapping a chip puts the example in the composer (it used to dispatch a
// 'forgie-fill' event that nothing listened for, so the chips did nothing).
function ExampleChip({ text, onPick }: { text: string; onPick: (text: string) => void }) {
  const { isSending } = useAssistantStore()
  const handleClick = () => {
    if (isSending) return
    onPick(text)
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isSending}
      className="text-left text-sm text-text-primary bg-surface-raised border border-border-default hover:border-border-strong rounded-lg px-3 py-2 max-xl:min-h-10 transition-colors disabled:opacity-50"
    >
      “{text}”
    </button>
  )
}

function HistoryIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  )
}

function NewChatIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6L6 18" />
      <path d="M6 6l12 12" />
    </svg>
  )
}
