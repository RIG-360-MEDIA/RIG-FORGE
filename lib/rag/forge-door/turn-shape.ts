/**
 * What the chat history keeps of one answer of the door: which answer, about
 * which place, and the rules behind it. The next question goes on from it, and
 * the notice "a rule you used has changed" reads it.
 */
import { z } from 'zod'

import { PLACE, RULES } from './reply'

// Answers stored before December 27, 2026 have damaged rules: the place still counts.
const DOOR_TURN = z.object({ answer: z.number().nullish(), asked: z.boolean(), place: PLACE.nullable(), rules: RULES.optional().catch(undefined) })
export type DoorTurn = z.infer<typeof DOOR_TURN>

/** What the door said in this turn, if it was the door that answered. */
export function doorTurnFrom(toolCalls: unknown): DoorTurn | null {
  if (!Array.isArray(toolCalls)) return null
  for (const call of toolCalls as Array<{ args?: { door?: unknown } } | null>) {
    const turn = DOOR_TURN.safeParse(call?.args?.door)
    if (turn.success) return turn.data
  }
  return null
}
