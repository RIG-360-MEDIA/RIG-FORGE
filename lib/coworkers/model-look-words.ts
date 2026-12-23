/** What came of asking a service for its list of models, in words for the admin. The page and the worker both use it. */
import type { Offer } from './service-list'

export interface LookRow { id: string; organizationId: string; userId: string; service: string; address: string; secret: string | null; state: 'waits' | 'looking' | 'done' | 'failed'; why: string | null; models: Offer[]; at: Date; startedAt: Date | null }

/** `canType`: the service is there and took the key, it only has no list we can read. */
export const LOOK_FAULTS: Readonly<Record<string, { words: string; canType: boolean }>> = {
  'key-refused': { words: 'The service refused the key. Copy it again, or make a new one there.', canType: false },
  'no-list': { words: 'The service gives no list of its models. Type the name of the model as the service writes it.', canType: true },
  'inside-address': { words: 'This address points inside a private network, so Forge does not use it.', canType: false },
  'not-secure': { words: 'This address is not secure (https).', canType: false },
  'bad-address': { words: 'This address is not right.', canType: false },
  'moved': { words: 'This address sends Forge somewhere else. Type the address it really has.', canType: false },
  'not-there': { words: 'Nothing answers at this address.', canType: false },
  'no-time': { words: 'It did not answer in time. Try again.', canType: false },
  'busy': { words: 'The service is busy, or its credit is used up. Try again later.', canType: false },
  'not-allowed': { words: 'Only an admin can add a model.', canType: false },
  'key-cannot-be-opened': { words: 'Forge cannot open the stored key. Paste it again.', canType: false },
}
export const lookFault = (why: string | null): string => LOOK_FAULTS[why ?? '']?.words ?? 'The list could not be read. Try again.'
