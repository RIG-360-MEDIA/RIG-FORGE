import { sign, type KeyObject } from 'node:crypto'

/** A command signed like the worker does, for tests that need odd ones. */
export function signText(command: object, key: KeyObject): { body: string; signature: string } {
  const body = JSON.stringify(command)
  return { body, signature: sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64') }
}
