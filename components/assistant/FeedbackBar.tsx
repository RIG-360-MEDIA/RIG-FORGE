'use client'

import { useState } from 'react'
// P5 UI (#52); imported here, above the icons, so #44's reason-list change below merges cleanly (RT-B-11).
import { P5_REASONS } from '@/lib/ui/p5/feedback-reasons'
import { useP5Features } from '@/lib/ui/p5/use-p5-flags'
import { ThumbsDown, ThumbsUp } from 'lucide-react'
import useDoorOn from './useDoorOn'

// Mirrors lib/feedback/feedback.ts (kept client-side to avoid server imports).
const REASONS: Array<{ key: string; label: string }> = [
  { key: 'wrong_figure', label: 'Wrong figure' },
  { key: 'wrong_state', label: 'Wrong state' },
  { key: 'old_document', label: 'Old document' },
  { key: 'not_found_but_exists', label: 'Said not found, but it exists' },
  { key: 'other', label: 'Other' },
]

type Phase = 'idle' | 'choosing' | 'saving' | 'saved' | 'error'

/**
 * Thumbs up/down under a document answer (gap G4). A thumbs-down asks why,
 * with reason tags; "Other" asks for a few words. Saved against the answer's
 * query log row; voting again replaces the vote.
 */
export default function FeedbackBar({ queryLogId, compact = false }: { queryLogId: string; compact?: boolean }) {
  const doorOn = useDoorOn()
  const [phase, setPhase] = useState<Phase>('idle')
  const [rating, setRating] = useState<'up' | 'down' | null>(null)
  const [reasons, setReasons] = useState<string[]>([])
  const [comment, setComment] = useState('')
  const [error, setError] = useState<string | null>(null)
  // With a P5 flag on: the six answer-v2 reasons. Those the server does not accept yet are shown, not selectable.
  const p5 = useP5Features().feedbackReasons
  const choices = p5 ? P5_REASONS.map((r) => ({ key: r.key, label: r.label, disabled: !r.submittable })) : REASONS.map((r) => ({ ...r, disabled: false }))

  async function send(r: 'up' | 'down', why: string[] = [], text = '') {
    setPhase('saving'); setError(null)
    try {
      const res = await fetch('/api/assistant/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ queryLogId, rating: r, reasons: why, comment: text || undefined }),
      })
      const j = (await res.json().catch(() => null)) as { error?: string | null } | null
      if (!res.ok) throw new Error(j?.error || 'Could not save')
      setRating(r)
      setPhase('saved')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save')
      setPhase(r === 'down' ? 'choosing' : 'error')
    }
  }

  const toggle = (k: string) => setReasons((rs) => (rs.includes(k) ? rs.filter((x) => x !== k) : [...rs, k]))
  const canSend = reasons.length > 0 && (!reasons.includes('other') || comment.trim().length > 0)
  const btn = 'p-1 rounded-full transition-colors hover:bg-text-primary/[0.06] disabled:opacity-40'

  return (
    <div className={compact ? 'mt-1' : 'mt-1.5'} aria-label="Rate this answer">
      <div className="flex items-center gap-1 text-text-secondary">
        {phase === 'saved' ? (
          <span className="font-mono text-[10px] text-text-muted">
            {rating === 'up' ? 'Thanks. Marked helpful.' : 'Thanks. An admin reviews these every week.'}
            <button type="button" className="ml-2 underline" onClick={() => { setPhase('idle'); setReasons([]); setComment('') }}>change</button>
          </span>
        ) : (
          <>
            <span className="font-mono text-[10px] text-text-muted mr-1">Was this right?</span>
            <button type="button" className={btn} title="Helpful" aria-label="Helpful" disabled={phase === 'saving'} onClick={() => void send('up')}>
              <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              className={[btn, phase === 'choosing' ? 'bg-text-primary/[0.06] text-text-primary' : ''].join(' ')}
              title="Not right"
              aria-label="Not right"
              aria-expanded={phase === 'choosing'}
              disabled={phase === 'saving'}
              onClick={() => setPhase(phase === 'choosing' ? 'idle' : 'choosing')}
            >
              <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            {doorOn && (
              <button type="button" className="ml-1 font-mono text-[10px] underline text-text-muted hover:text-text-primary disabled:opacity-40" disabled={phase === 'saving'} onClick={() => void send('down', ['wrong_figure'])}>
                This figure is wrong
              </button>
            )}
          </>
        )}
      </div>
      {phase === 'choosing' || (phase === 'saving' && reasons.length > 0) ? (
        <div className="mt-1.5 rounded-card border border-border-default bg-surface-raised p-2 space-y-2 max-w-md">
          <p className="font-mono text-[10px] uppercase tracking-widest text-text-muted">What was wrong?</p>
          <div className="flex flex-wrap gap-1.5">
            {choices.map((r) => (
              <button
                key={r.key}
                type="button"
                disabled={r.disabled}
                title={r.disabled ? 'Recorded once reasons are enabled (S7.03)' : undefined}
                aria-pressed={reasons.includes(r.key)}
                onClick={() => toggle(r.key)}
                className={[
                  'px-2 py-1 rounded-full border font-mono text-[10px] transition-colors disabled:opacity-40 disabled:cursor-not-allowed',
                  reasons.includes(r.key)
                    ? 'border-text-primary bg-text-primary text-background-primary'
                    : 'border-border-default text-text-secondary hover:border-border-strong hover:text-text-primary',
                ].join(' ')}
              >
                {r.label}
              </button>
            ))}
          </div>
          {reasons.includes('other') || reasons.includes('not_found_but_exists') ? (
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value.slice(0, 1000))}
              rows={2}
              placeholder={reasons.includes('not_found_but_exists') ? 'Which document has it? (name or folder)' : 'What was wrong?'}
              className="w-full rounded-card border border-border-default bg-transparent px-2 py-1 text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:border-border-strong"
            />
          ) : null}
          {error && <p className="text-[11px] text-status-danger">{error}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!canSend || phase === 'saving'}
              onClick={() => void send('down', reasons, comment.trim())}
              className="h-7 px-3 rounded-card bg-[#1A1A1A] text-white font-mono text-[10px] uppercase tracking-[0.12em] disabled:opacity-40 dark:bg-[#EDEDEA] dark:text-[#1A1A1A]"
            >
              {phase === 'saving' ? 'Sending…' : 'Send'}
            </button>
            <button type="button" onClick={() => { setPhase('idle'); setError(null) }} className="h-7 px-3 font-mono text-[10px] uppercase tracking-[0.12em] text-text-secondary hover:text-text-primary">
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {phase === 'error' && error && <p className="mt-1 text-[11px] text-status-danger">{error}</p>}
    </div>
  )
}
