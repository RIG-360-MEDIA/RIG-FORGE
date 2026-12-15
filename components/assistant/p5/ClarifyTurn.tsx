'use client'

import { useState } from 'react'

import { answerText, showAllText, type ClarifyTurnModel } from '@/lib/ui/p5/clarify-turn'

/** One question, option chips, a free-text answer and a "show all cases" button. */
export default function ClarifyTurn({ turn, onSend, disabled = false }: { turn: ClarifyTurnModel; onSend: (text: string) => void; disabled?: boolean }) {
  const [text, setText] = useState('')
  const send = (t: string) => { const v = answerText(t); if (v && !disabled) onSend(v) }
  const chip = 'rounded-full border border-border-default px-2.5 py-1 font-mono text-[11px] text-text-secondary transition-colors hover:border-border-strong hover:text-text-primary disabled:opacity-40'
  return (
    <div className="not-prose mt-1 space-y-2" role="group" aria-label="Clarifying question">
      <p className="text-sm text-text-primary">{turn.question}</p>
      {turn.options.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {turn.options.map((o) => <button key={o} type="button" className={chip} disabled={disabled} onClick={() => send(o)}>{o}</button>)}
        </div>
      )}
      <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); send(text); setText('') }}>
        <input
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, 500))}
          disabled={disabled}
          placeholder={turn.hindi ? 'अपना उत्तर लिखें' : 'Type your answer'}
          aria-label={turn.hindi ? 'अपना उत्तर' : 'Your answer'}
          className="min-w-0 flex-1 rounded border border-border-default bg-transparent px-2 py-1 text-xs text-text-primary"
        />
        <button type="submit" disabled={disabled || !text.trim()} className={chip}>{turn.hindi ? 'भेजें' : 'Send'}</button>
      </form>
      <button type="button" disabled={disabled} onClick={() => send(showAllText(turn.hindi))} className={`${chip} border-dashed`}>
        {turn.hindi ? 'सभी स्थितियाँ दिखाएँ' : 'Show all cases'}
      </button>
    </div>
  )
}
