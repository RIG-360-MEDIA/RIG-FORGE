/**
 * A NAS path as the app accepts it from a browser: "/" or "/Folder/file.pdf".
 *
 * The connector on the box only collapses slashes, so "../" segments reached
 * the SMB server as written and containment depended on the share settings.
 * The app now refuses them itself: no "." or ".." segment, no backslash (a
 * Windows separator), no control characters, at most 1000 characters.
 */
export function isSafeNasPath(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 1000) return false
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return false
  if (!raw.startsWith('/')) return false
  return raw.split('/').every((seg) => seg !== '.' && seg !== '..')
}

/** A file's name without any folder part, for building a destination path. */
export function baseName(name: string): string {
  return name.split(/[\\/]/).filter(Boolean).pop() ?? ''
}
