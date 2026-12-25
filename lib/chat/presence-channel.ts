import { createHmac } from 'node:crypto'

/**
 * The "who is online" channel of one company. Supabase lets anyone holding the
 * public key join a channel by name, so the name cannot be guessed from the
 * company id: only a signed-in user is told it (GET /api/chat/realtime-token).
 */
export function presenceChannelFor(organizationId: string, secret: string): string {
  const tag = createHmac('sha256', secret).update(`presence:${organizationId}`).digest('hex').slice(0, 32)
  return `presence:${tag}`
}
