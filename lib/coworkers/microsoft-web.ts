/** The page's way to the Microsoft sign-in. Without Forge's number at Microsoft the page says that it is not set up yet. */
import { MicrosoftSignIns } from './microsoft-signin'
import type { Coworkers } from './web'

export const microsoftOf = (c: Pick<Coworkers, 'db'>): MicrosoftSignIns =>
  new MicrosoftSignIns({ db: c.db, clientId: process.env.MICROSOFT_CLIENT_ID ?? '', hasSecret: Boolean(process.env.MICROSOFT_CLIENT_SECRET), lockSecret: process.env.FIELD_ENCRYPTION_KEY ?? '' })
