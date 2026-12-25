/** Reads a login for a seed script from the environment. No defaults: a built-in password is a public password. */
export interface SeedLogin {
  email: string
  password: string
}

const MIN_LENGTH = 12
const MAX_BYTES = 72 // bcrypt ignores everything after this

export function readSeedLogin(env: Record<string, string | undefined>, prefix: string): SeedLogin {
  const email = env[`${prefix}_EMAIL`]?.trim().toLowerCase() ?? ''
  const password = env[`${prefix}_PASSWORD`] ?? ''
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error(`Set ${prefix}_EMAIL to a valid email address`)
  if (password.length < MIN_LENGTH) throw new Error(`Set ${prefix}_PASSWORD to at least ${MIN_LENGTH} characters`)
  if (Buffer.byteLength(password, 'utf8') > MAX_BYTES) throw new Error(`${prefix}_PASSWORD must be at most ${MAX_BYTES} bytes`)
  return { email, password }
}
