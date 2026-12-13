import fs from 'node:fs'
for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}
async function main() {
  const { brainBaseUrl } = await import('../../lib/llm/provider')
  const base = brainBaseUrl()!
  const h: Record<string, string> = { 'content-type': 'application/json', 'CF-Access-Client-Id': process.env.CF_ACCESS_CLIENT_ID ?? '', 'CF-Access-Client-Secret': process.env.CF_ACCESS_CLIENT_SECRET ?? '' }
  const t0 = Date.now()
  const r = await fetch(`${base}/chat/completions`, { method: 'POST', headers: h, body: JSON.stringify({ model: process.env.BRAIN_LLM_MODEL || 'qwen3.8:27b', messages: [{ role: 'user', content: 'Reply with the word OK.' }], max_tokens: 5 }) })
  console.log('status', r.status, 'ms', Date.now() - t0, (await r.text()).slice(0, 120).replace(/\s+/g, ' '))
}
main().catch((e) => console.log('error', (e as Error).message.slice(0, 120)))
