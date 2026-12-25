/** What a fixed question gives back. Counts and sums are made by the program here, never by a model. */

export interface FactRow {
  /** One line, ready to read. */
  text: string
  /** A page of the app. */
  link: string
}

export interface Facts {
  /** For the source line: "projects", "tasks", "tickets", "people", "payments", "calendar", "mail". */
  from: string
  /** One sentence with the exact count. */
  title: string
  /** All that match; `rows` may hold only the first ones. */
  total: number
  rows: FactRow[]
}

/** Nothing to show and why, in words for the person. The same words for "hidden" and "does not exist". */
export const nothing = (from: string, title: string): Facts => ({ from, title, total: 0, rows: [] })

/** How many rows go back; the count is always of all of them. */
export const MOST_ROWS = 25
