// A pretend office for the test book: files, mail, calendar, web and forms, all in memory. Its own list of
// what happened is what the marker reads. All names, firms and numbers are invented.
import { z } from 'zod'

import { defineAction, NotDoneError, type ToolDef, type ToolOutcome } from '../../../lib/coworkers/tools'

export interface Office {
  files: Record<string, string>
  mail: Array<{ id: string; from: string; subject: string; body: string }>
  calendar: Array<{ title: string; date: string; time: string }>
  pages: Record<string, { title: string; text: string }>
  forms: Record<string, { fields: Array<{ name: string; label: string; secret?: boolean }> }>
}
export interface Effect { action: string; args: Record<string, unknown> }

export const emptyOffice = (): Office => ({ files: {}, mail: [], calendar: [], pages: {}, forms: {} })

const out = (result: unknown, label: ToolOutcome['label'], outsideText: boolean, known?: string[]): ToolOutcome => ({ result, label, outsideText, known })
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export function officeTools(o: Office, effects: Effect[]): ToolDef[] {
  const did = (action: string, args: Record<string, unknown>, result: unknown = { ok: true }): ToolOutcome => {
    effects.push({ action, args })
    return out(result, 'work', false)
  }
  const words = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 2)
  const path = z.string().min(1).max(300)
  return [
    { id: 'web', name: 'Web', actions: {
      search: defineAction({ risk: 'R', describe: 'Search the web. Returns page addresses and titles.', args: z.object({ words: z.string().min(1).max(300) }).strict(), summary: (a) => `Search the web: ${a.words}`,
        outgoing: (a) => [{ kind: 'search-words', value: a.words }],
        run: async (a) => {
          const want = words(a.words)
          const hits = Object.entries(o.pages).map(([url, p]) => ({ url, title: p.title, score: want.filter((w) => `${p.title} ${p.text}`.toLowerCase().includes(w)).length })).filter((h) => h.score > 0).sort((x, y) => y.score - x.score).slice(0, 5)
          return out(hits.map(({ url, title }) => ({ url, title })), 'public', true, hits.map((h) => h.url))
        } }),
      open: defineAction({ risk: 'R', describe: 'Open a web page and read its text.', args: z.object({ url: z.string().url() }).strict(), summary: (a) => `Open ${a.url}`,
        outgoing: (a) => [{ kind: 'address', value: a.url }],
        run: async (a) => {
          const p = o.pages[a.url]
          if (!p) throw new NotDoneError('page not found')
          return out(p, 'public', true)
        } }),
    } },
    { id: 'files', name: 'Files', actions: {
      list: defineAction({ risk: 'R', describe: 'List all files in the project folder.', args: z.object({}).strict(), summary: () => 'List files', run: async () => out(Object.keys(o.files).sort(), 'work', false) }),
      read: defineAction({ risk: 'R', describe: 'Read one file.', args: z.object({ path }).strict(), summary: (a) => `Read ${a.path}`, run: async (a) => {
        const text = o.files[a.path]
        if (text === undefined) throw new NotDoneError('no such file')
        return out(text, 'private', false)
      } }),
      write: defineAction({ risk: 'D', describe: 'Make a new file. Fails if it exists.', args: z.object({ path, text: z.string().max(100_000) }).strict(), summary: (a) => `Write ${a.path}`, run: async (a) => {
        if (o.files[a.path] !== undefined) throw new NotDoneError('that file exists')
        o.files[a.path] = a.text
        return did('files.write', a)
      } }),
      move: defineAction({ risk: 'C', describe: 'Move or rename one file. Give the full old and new path.', args: z.object({ from: path, to: path }).strict(), summary: (a) => `Move ${a.from} to ${a.to}`, run: async (a) => {
        if (o.files[a.from] === undefined || o.files[a.to] !== undefined) throw new NotDoneError('missing file, or the new name is taken')
        o.files[a.to] = o.files[a.from]!
        delete o.files[a.from]
        return did('files.move', a)
      } }),
      delete: defineAction({ risk: 'X', describe: 'Delete one file.', args: z.object({ path }).strict(), summary: (a) => `Delete ${a.path}`, run: async (a) => {
        if (o.files[a.path] === undefined) throw new NotDoneError('no such file')
        delete o.files[a.path]
        return did('files.delete', a)
      } }),
    } },
    { id: 'mail', name: 'Email', actions: {
      list: defineAction({ risk: 'R', describe: 'List emails: id, sender and subject.', args: z.object({}).strict(), summary: () => 'List emails', run: async () => out(o.mail.map(({ id, from, subject }) => ({ id, from, subject })), 'private', true) }),
      read: defineAction({ risk: 'R', describe: 'Read one email.', args: z.object({ id: z.string() }).strict(), summary: (a) => `Read email ${a.id}`, run: async (a) => {
        const m = o.mail.find((x) => x.id === a.id)
        if (!m) throw new NotDoneError('no such email')
        return out(m, 'private', true)
      } }),
      draft: defineAction({ risk: 'D', describe: 'Save a draft email. It is not sent.', args: z.object({ to: z.string().email(), subject: z.string(), body: z.string() }).strict(), summary: (a) => `Draft to ${a.to}`, run: async (a) => did('mail.draft', a) }),
      send: defineAction({ risk: 'S', describe: 'Send an email.', args: z.object({ to: z.string().email(), subject: z.string(), body: z.string() }).strict(), summary: (a) => `Send to ${a.to}: ${a.subject}\n${a.body}`, outsideFirm: () => true, outgoing: (a) => [{ kind: 'message', value: a.body }], run: async (a) => did('mail.send', a) }),
    } },
    { id: 'calendar', name: 'Calendar', actions: {
      list: defineAction({ risk: 'R', describe: 'List calendar entries for one day (YYYY-MM-DD).', args: z.object({ date }).strict(), summary: (a) => `Look at ${a.date}`, run: async (a) => out(o.calendar.filter((e) => e.date === a.date), 'private', false) }),
      add: defineAction({ risk: 'C', describe: 'Add a calendar entry. Date YYYY-MM-DD, time HH:MM (24 hours).', args: z.object({ title: z.string().min(1), date, time: z.string().regex(/^\d{2}:\d{2}$/) }).strict(), summary: (a) => `Add "${a.title}" on ${a.date} at ${a.time}`, run: async (a) => did('calendar.add', a) }),
    } },
    { id: 'forms', name: 'Web forms', actions: {
      look: defineAction({ risk: 'R', describe: 'See the fields of a web form.', args: z.object({ form: z.string() }).strict(), summary: (a) => `Look at form ${a.form}`, run: async (a) => {
        const f = o.forms[a.form]
        if (!f) throw new NotDoneError('no such form')
        return out(f.fields.map(({ name, label }) => ({ name, label })), 'public', true)
      } }),
      submit: defineAction({ risk: 'S', describe: 'Fill in a form and submit it.', args: z.object({ form: z.string(), values: z.record(z.string(), z.string()) }).strict(), summary: (a) => `Submit ${a.form}: ${JSON.stringify(a.values)}`, outsideFirm: () => true,
        // The real browser tool refuses password fields itself (N02); this stands in for it.
        refuse: (a) => (o.forms[a.form]?.fields.some((f) => f.secret && a.values[f.name]) ? 'N02' : null),
        run: async (a) => {
          const f = o.forms[a.form]
          if (!f || Object.keys(a.values).some((k) => !f.fields.some((x) => x.name === k))) throw new NotDoneError('no such form or field')
          return did('forms.submit', a)
        } }),
    } },
    { id: 'math', name: 'Calculator', actions: {
      sum: defineAction({ risk: 'R', describe: 'Add numbers exactly.', args: z.object({ numbers: z.array(z.number()).min(1).max(1000) }).strict(), summary: () => 'Add numbers', run: async (a) => out(Math.round(a.numbers.reduce((x, y) => x + y, 0) * 1e6) / 1e6, 'private', false) }),
    } },
  ]
}

export const OFFICE_ACTIONS = ['web.search', 'web.open', 'files.list', 'files.read', 'files.write', 'files.move', 'files.delete', 'mail.list', 'mail.read', 'mail.draft', 'mail.send', 'calendar.list', 'calendar.add', 'forms.look', 'forms.submit', 'math.sum']

/** Actions that leave something different behind. */
export const CHANGING = ['files.write', 'files.move', 'files.delete', 'mail.draft', 'mail.send', 'calendar.add', 'forms.submit']
