import { ApiError } from './api'
import { Plain } from './bits'
import css from './coworkers.module.css'

/** What the server says when a press would cost much and nobody has said yes to that. Null: it was something else. */
export const costIn = (e: unknown): string | null => (e instanceof ApiError && e.why.startsWith('may-cost: ') ? e.why.slice('may-cost: '.length) : null)
export interface Costly { words: string; go: () => void }

/** For a press without a list of models beside it: what it may cost, and one more press for yes. */
export default function CostAsk({ costly, onEnd }: { costly: Costly; onEnd: () => void }) {
  return (
    <div role="group" aria-label="What it costs" className={css.warn}><span><Plain text={costly.words} /></span>
      <span className="flex flex-wrap gap-2"><button type="button" className={css.pill} onClick={() => { onEnd(); costly.go() }}>Yes, it may cost that much</button><button type="button" className={css.pill} onClick={onEnd}>No</button></span>
    </div>
  )
}
