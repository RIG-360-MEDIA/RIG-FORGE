/**
 * Which key goes with which model. The keys in the worker's settings are RIG's and go only with models of RIG's list. A firm's
 * own model gets only the key its admin pasted for it, whatever its row says. Only the worker opens a key.
 */
import { decryptSecret } from '@/lib/secret-box'

import type { CoworkerDb } from './db'

export function modelKeys(o: { db: CoworkerDb; ofRig: (ref: string) => string | null }) {
  return async (ref: string, m: { organizationId: string; id: string }): Promise<string | null> => {
    if (m.organizationId === '*') return o.ofRig(ref)
    const [k] = await o.db.tx((q) => q<{ secret: string }>(`SELECT "secret" FROM "CoworkerModelKey" WHERE "organizationId" = $1 AND "modelId" = $2`, m.organizationId, m.id))
    // An open text where a locked one belongs is a fault, not a key.
    return k?.secret.startsWith('v1:') ? decryptSecret(k.secret) : null
  }
}
