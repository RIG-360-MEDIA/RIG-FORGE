/**
 * When a streamText call fails, the AI SDK rejects every result promise
 * (usage, steps, finishReason, ...). Any that the caller never awaits would be
 * an unhandled rejection, and Node exits on one (the 9 Dec 2026 baseline eval
 * died so, with no message; PR-G). Observing them all up front prevents that;
 * awaits made later still see the rejection.
 */
const RESULT_PROMISES = ['usage', 'totalUsage', 'steps', 'finishReason', 'text', 'response', 'content', 'toolCalls', 'toolResults', 'providerMetadata', 'warnings', 'request'] as const

export function observeResultPromises(result: object): void {
  for (const k of RESULT_PROMISES) {
    const p: unknown = (result as Record<string, unknown>)[k]
    if (p && typeof (p as Promise<unknown>).then === 'function') (p as Promise<unknown>).then(undefined, () => {})
  }
}
