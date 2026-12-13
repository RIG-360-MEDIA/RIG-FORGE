/**
 * Diagnosis trace hook (diag/trace-20261213, local only, never merged).
 * A no-op unless a harness installs a sink on globalThis.__ragTrace; it never
 * changes what the pipeline does, it only records what it saw.
 */
type Sink = (stage: string, data: Record<string, unknown>) => void
export function trace(stage: string, data: Record<string, unknown>): void {
  const sink = (globalThis as { __ragTrace?: Sink }).__ragTrace
  if (sink) {
    try { sink(stage, data) } catch { /* a trace never breaks the pipeline */ }
  }
}
