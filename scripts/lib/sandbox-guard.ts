/**
 * Guards for scripts that write: the sandbox database schema (dev_perm) and
 * the dev_ Qdrant collections only, unless the owner approved a production
 * run. Values (URLs, keys) are never printed.
 */
import fs from 'node:fs'

/** Load KEY=value lines from an env file into process.env (existing values win). */
export function loadEnvFile(file: string): void {
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
    if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
  }
}

/** The schema a Postgres URL points at (`?schema=`), or 'public'. */
export function schemaOf(url: string): string {
  try {
    return new URL(url).searchParams.get('schema') ?? 'public'
  } catch {
    return 'public'
  }
}

/** The URL, if it points at the sandbox schema dev_perm; throws otherwise. */
export function requireSandboxUrl(url: string | undefined): string {
  if (!url) throw new Error('no DATABASE_URL / DIRECT_URL in the env file')
  const schema = schemaOf(url)
  if (schema !== 'dev_perm') throw new Error(`refusing: the database URL points at schema "${schema}", not the sandbox dev_perm`)
  return url
}

/** A Qdrant collection this tool may write to: dev_ ones, or a live one only with the owner's approval flag. */
export function requireDevCollection(name: string, ownerApprovedLive: boolean): string {
  if (!name) throw new Error('no collection name')
  if (name.startsWith('dev_')) return name
  if (ownerApprovedLive) return name
  throw new Error(`refusing: "${name}" is a live collection. Production payload sync is a separate, owner-approved step (--owner-approved-live).`)
}
