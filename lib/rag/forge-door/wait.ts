/**
 * One question from ticket to answer. A hard question takes 1 to 4 minutes,
 * longer than a web line stays open, so the app comes back for it.
 */
import type { DoorSource } from './reply'
import type { Broken, Door, DoorQuestion, DoorTrouble } from './client'
import type { DoorReply } from './reply'

const EVERY_MS = 2_500
/** Four minutes for a hard question, and some time in the line before it. */
const LONGEST_MS = 6 * 60_000
/** Looks in a row that may fail before the door counts as gone. */
const BREAKS = 4

export interface WaitOptions {
  /** Hears after every look what the door is doing now. */
  onSteps?: (steps: string[], pages?: DoorSource[]) => void
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

export type Waited = { kind: 'done'; reply: DoorReply } | Broken | DoorTrouble

const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms) })

export async function askAndWait(door: Door, question: DoorQuestion, options: WaitOptions = {}): Promise<Waited> {
  const { now = Date.now, sleep = pause } = options
  const until = now() + LONGEST_MS
  const first = await once(door, question, until, { ...options, now, sleep })
  if (first.kind === 'lost') { // the door was restarted and forgot the question
    const again = await once(door, question, until, { ...options, now, sleep })
    return again.kind === 'lost' ? { kind: 'failed', code: 404 } : again
  }
  if (first.kind === 'failed' && first.code === 404 && question.place && 'number' in question.place) { // the library was rebuilt: the place has another number now
    const { place: _gone, ...without } = question
    const again = await once(door, without, until, { ...options, now, sleep })
    return again.kind === 'lost' ? { kind: 'failed', code: 404 } : again
  }
  return first
}

async function once(door: Door, question: DoorQuestion, until: number, how: WaitOptions & Required<Pick<WaitOptions, 'now' | 'sleep'>>): Promise<Waited | { kind: 'lost' }> {
  const started = await door.start(question)
  if (started.kind !== 'started') return started
  let breaks = 0
  while (how.now() < until) {
    await how.sleep(EVERY_MS)
    const got = await door.look(question.readers[0]!.user, started.ticket)
    if (got.kind === 'waiting') {
      breaks = 0
      how.onSteps?.(got.steps, got.pages)
    } else if (got.kind !== 'unreachable' || ++breaks > BREAKS) {
      return got
    }
  }
  return { kind: 'failed', code: 408 }
}
