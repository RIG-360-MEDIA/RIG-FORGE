/**
 * Operational alerts from the app (plan ST0.02.06 HOW g; AL-23/AL-24 family).
 * Always logged with an [ALERT] tag (Render logs); also sent to Telegram when
 * OPS_ALERT_TELEGRAM_BOT_TOKEN and OPS_ALERT_TELEGRAM_CHAT_ID are set. A send
 * failure is logged and never blocks the action that raised the alert.
 * The text carries names, ids and hashes only, never a secret or a body.
 */
const TIMEOUT_MS = 5000

export async function raiseAlert(title: string, fields: Record<string, unknown>, env: Record<string, string | undefined> = process.env): Promise<void> {
  const text = `${title}\n${Object.entries(fields).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n')}`.slice(0, 3500)
  console.warn(`[ALERT] ${text.replace(/\n/g, ' | ')}`)
  const bot = env.OPS_ALERT_TELEGRAM_BOT_TOKEN?.trim(), chat = env.OPS_ALERT_TELEGRAM_CHAT_ID?.trim()
  if (!bot || !chat) return
  try {
    const res = await fetch(`https://api.telegram.org/bot${bot}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text }), signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) console.error(`[ALERT] telegram send failed: HTTP ${res.status}`)
  } catch (err) {
    console.error('[ALERT] telegram send failed:', err instanceof Error ? err.name : 'error')
  }
}
