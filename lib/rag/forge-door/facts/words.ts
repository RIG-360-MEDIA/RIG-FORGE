/** Small pieces of text used by the fixed questions. */
export const day = (date: Date): string =>
  date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })

/** Stored names are shown on one line and never as markup or as a link of their own. */
export const clean = (text: string, longest = 140): string => text.replace(/\s+/g, ' ').trim().slice(0, longest)

export const many = (count: number, one: string, more = `${one}s`): string => `${count} ${count === 1 ? one : more}`

export const lower = (value: string): string => value.toLowerCase().replace(/_/g, ' ')

export const projectLink = (id: string): string => `/dashboard/projects/${id}`
export const ticketLink = (id: string): string => `/dashboard/tickets/${id}`
export const PEOPLE_LINK = '/dashboard/people'
