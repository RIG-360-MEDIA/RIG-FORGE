/**
 * Per-stage trace hook for the RAG pipeline (plan S0.02 PR-D, S0.08).
 *
 * `trace(stage, data)` is a no-op unless a sink is installed: then it hands
 * the sink what a stage saw. It never changes what the pipeline does, and a
 * sink that throws never breaks an answer. Pass a function for data that
 * costs something to build; it is only called when a sink is installed.
 *
 * The sink lives on globalThis so that every copy of this module (Next.js can
 * load one per bundle, a script harness another) reports to the same sink.
 * The diagnosis harness of 13 Dec (scripts/diag/trace-run.ts) installs it by
 * setting globalThis.__ragTrace directly; setTraceSink does the same.
 */
export type TraceData = Record<string, unknown>
export type TraceSink = (stage: string, data: TraceData) => void

const KEY = '__ragTrace'
type Holder = { [KEY]?: TraceSink }

function currentSink(): TraceSink | undefined {
  return (globalThis as Holder)[KEY]
}

/** Install a sink, or remove it with null. */
export function setTraceSink(sink: TraceSink | null): void {
  if (sink) (globalThis as Holder)[KEY] = sink
  else delete (globalThis as Holder)[KEY]
}

/** True when a sink is installed (for hooks that would otherwise collect data for nothing). */
export function traceEnabled(): boolean {
  return currentSink() !== undefined
}

export function trace(stage: string, data: TraceData | (() => TraceData)): void {
  const sink = currentSink()
  if (!sink) return
  try {
    sink(stage, typeof data === 'function' ? data() : data)
  } catch {
    // A trace never breaks the pipeline.
  }
}
