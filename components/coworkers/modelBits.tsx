'use client'

import { useCallback, useState } from 'react'

import { ApiError } from './api'
import { useLastWords } from './lastWords'

/** What the model screens can be told, in plain words. Codes the page knows already keep its words. */
const WORDS: Record<string, string> = {
  'not-allowed': 'Only an admin can do this.',
  'bad-service': 'This service is not on the list.',
  'bad-address': 'This address is not right. It starts with https:// and has no key in it.',
  'bad-key': 'This does not look like a key. Copy it again, without spaces.',
  'key-gone': 'The key is no longer here. Paste it again.',
  'bad-name': 'Give it a name of up to 60 letters.',
  'bad-size': 'The sizes are not right. It must read at least 16,000 and cannot write more than it reads.',
  'bad-price': 'Enter what it costs. If it really costs nothing, tick that.',
  'bad-people': 'One of these people is no longer here. Choose again.',
  'too-many-models': 'You have as many models as you can have. Take one away first.',
  'must-not-train': 'Work content is only allowed with a paid account that does not train on it.',
  'bad-spare': 'This spare model cannot be used. Choose another.',
  'stopped-by-rig': 'RIG has stopped this model, so only RIG can start it again.',
  'not-yours': 'This model belongs to RIG. You can stop it for your firm, not take it away.',
  'no-such-model': 'This model is gone. Choose another.',
  'model-not-available': 'This model is not on the list any more. Choose another.',
  'not-for-you': 'Your admin gives this model to other people only.',
  'private-content': 'This model is outside our office, and this job holds private content.',
  'identity-content': 'This job holds an identity document. No model may read it.',
  'work-content-not-allowed': 'This model is outside our office, and your firm has not allowed it for work content.',
  'no-model-for-pictures': 'This model cannot see pictures.',
  'not-tested-for-tools': 'This model is not tested for working with tools.',
  'not-tested-for-browser': 'This model has not passed the exam for working in a browser.',
  'not-tested-for-desktop': 'This model has not passed the exam for working in programs.',
  'bad-amount': 'This is not an amount of money.',
  'too-little': 'This is not more than what is allowed or used now.',
  'not-standing': 'This job goes on already.',
  'asked-already': 'Your admin was already asked.',
  'same-model': 'Choose two different models.',
  'too-many-open': 'Two comparisons are still running. Wait for one of them.',
  'not-finished': 'Wait until both have answered.',
  'must-stay-on': 'This one protects you, so it cannot be switched off.',
}
export const say = (e: unknown): string => (e instanceof ApiError ? WORDS[e.why] ?? e.message : e instanceof Error ? e.message : 'Something went wrong. Nothing was changed.')

/** One press at a time; its problem in plain words. */
export function useDo(): { busy: boolean; error: string | null; clear: () => void; go: (fn: () => Promise<unknown>) => Promise<boolean> } {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refused = useLastWords(error)
  const go = useCallback(async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try { await fn(); return true } catch (e) { setError(say(e)); refused(say(e)); return false } finally { setBusy(false) }
  }, [refused])
  return { busy, error, clear: useCallback(() => setError(null), []), go }
}

export const rs = (n: number): string => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(n) ? 0 : 2 })}`
export const day = (at: string): string => new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
/** An empty box is no number, never zero. */
export const num = (text: string): number => (text.trim() === '' ? NaN : Number(text.replace(/[,₹\s]/g, '')))
/** An amount that is typed. What is not one stops here with words: sent on, it would arrive as "no limit". */
export function amount(text: string): number {
  const n = num(text)
  if (!Number.isFinite(n) || n < 0) throw new Error(WORDS['bad-amount'])
  return n
}
export function Problem({ words }: { words: string | null }) {
  return words ? <p role="alert" className="text-sm text-[color:var(--bad)]">{words}</p> : null
}
