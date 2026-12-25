/**
 * The person's own mouse and keys, on their way to the coworker's browser. Passwords pass here: nothing of it is kept,
 * logged or put into the state of the page.
 */
export const WIDE = 1280
export const HIGH = 800
const MOST = 200

export type HandsEvent =
  | { kind: 'mouse'; type: 'move' | 'down' | 'up' | 'wheel'; x: number; y: number; button?: 'left' | 'middle' | 'right' | 'none'; clicks?: number; dx?: number; dy?: number; modifiers?: number }
  | { kind: 'key'; type: 'down' | 'up'; key: string; code?: string; number?: number; text?: string; modifiers?: number }
  | { kind: 'text'; text: string }
  | { kind: 'answer'; yes: boolean; text?: string }
  | { kind: 'file'; cancel: true }

interface Held { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }
export const modifiersOf = (e: Held): number => (e.altKey ? 1 : 0) + (e.ctrlKey ? 2 : 0) + (e.metaKey ? 4 : 0) + (e.shiftKey ? 8 : 0)

/** A place on the shown picture, counted on the real page of 1280 × 800. */
export function placeOn(box: { left: number; top: number; width: number; height: number }, at: { clientX: number; clientY: number }): { x: number; y: number } {
  const on = (n: number, most: number): number => Math.min(most - 1, Math.max(0, Math.round(n)))
  return { x: on(((at.clientX - box.left) / Math.max(1, box.width)) * WIDE, WIDE), y: on(((at.clientY - box.top) / Math.max(1, box.height)) * HIGH, HIGH) }
}

interface Pressed extends Held { key: string; code: string; keyCode: number }
/** One key as the browser there wants it. Null: it is written another way (a paste, or a keyboard that puts words together). */
export function keyEvent(e: Pressed, type: 'down' | 'up'): HandsEvent | null {
  if (e.keyCode === 229 || e.key === 'Process' || e.key === 'Unidentified' || e.key === 'Dead') return null
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') return null
  const letter = e.key === 'Enter' ? '\r' : e.key.length <= 2 && [...e.key].length === 1 && !e.ctrlKey && !e.metaKey ? e.key : undefined
  return { kind: 'key', type, key: e.key, ...(e.code ? { code: e.code } : {}), number: e.keyCode, ...(type === 'down' && letter ? { text: letter } : {}), modifiers: modifiersOf(e) }
}

/** Keeps the order: one request at a time, and of a row of moves only the last. What could not be sent is dropped, never sent later. */
export class HandsLine {
  private waiting: HandsEvent[] = []
  private going: Promise<void> | null = null
  constructor(private readonly send: (events: HandsEvent[]) => Promise<void>, private readonly onFail: (e: unknown) => void) {}

  add(...events: HandsEvent[]): void {
    for (const e of events) {
      const last = this.waiting.at(-1)
      if (e.kind === 'mouse' && e.type === 'move' && last?.kind === 'mouse' && last.type === 'move') this.waiting[this.waiting.length - 1] = e
      else this.waiting.push(e)
    }
    this.going ??= this.go()
  }
  /** Ends when all that was added is there. */
  async done(): Promise<void> { while (this.going) await this.going }
  drop(): void { this.waiting = [] }

  private async go(): Promise<void> {
    await Promise.resolve()
    while (this.waiting.length > 0) {
      const now = this.waiting.splice(0, MOST)
      try { await this.send(now) } catch (e) { this.waiting = []; this.onFail(e) }
    }
    this.going = null
  }
}
