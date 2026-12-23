/** Which of their computers a job works on (S13). A job begins on the only one that is on; with several, the person says which. */
import { z } from 'zod'

import { choices, chooseComputer } from './computers'
import type { CoworkerDb } from './db'
import { all, list, T, YES } from './gives'
import { defineAction, NotDoneError, type ToolDef } from './tools'

const KIND = { windows: 'PC', chrome: 'browser' } as const

export function computerTools(cfg: { db: CoworkerDb; now?: () => number }): ToolDef[] {
  const now = cfg.now ?? Date.now
  return [{
    id: 'computers', name: 'Your computers', about: 'see which of the person’s computers are on, and which one to use',
    actions: {
      list: defineAction({
        returns: all({ computers: list({ name: T, kind: T, on: YES, here: YES, screen: T, programs: z.array(T), folders: z.array(T) }) }),
        risk: 'R', describe: 'See the person’s computers: which are on, which one this job works on (here), and what is there.', args: z.strictObject({}), summary: () => 'See which of your computers are on',
        run: async (_a, ctx) => {
          const found = await cfg.db.tx((q) => choices(q, ctx, now()))
          return { result: { computers: found.map(({ kind, state, old, ...c }) => ({ ...c, kind: KIND[kind], screen: c.on ? state : 'off', ...(old ? { update: 'Forge Helper there has to be updated for the newest work' } : {}) })) }, label: 'private', outsideText: false }
        },
      }),
      use: defineAction({
        returns: all({ here: T }),
        risk: 'C', describe: 'Work on this one of their computers for the rest of the job.', args: z.strictObject({ name: z.string().min(1).max(60).describe('The exact name from computers.list') }), summary: (a) => `Work on "${a.name}" for the rest of this job`,
        run: async (a, ctx) => {
          const r = await cfg.db.tx((q) => chooseComputer(q, ctx, a, new Date(now())))
          if (!r.ok) throw new NotDoneError(r.why)
          return { result: { here: r.name }, label: 'private', outsideText: false }
        },
        check: async (a, ctx) => ({ happened: (await cfg.db.tx((q) => choices(q, ctx, now()))).some((c) => c.here && c.name.toLowerCase() === a.name.trim().toLowerCase()) ? 'yes' : 'no' }),
      }),
    },
  }]
}
