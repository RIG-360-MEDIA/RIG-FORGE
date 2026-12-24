import type { NextResponse } from 'next/server'

import type { NoteResult } from './notes'
import { refused } from './web'

/** Why a note was not kept, with how many letters are too many where that is the reason. */
export const noteRefused = (r: { ok: false; why: (NoteResult & { ok: false })['why'] | 'too-long'; free?: number }): NextResponse => refused(r.free ? `${r.why}: ${r.free} letters too many` : r.why)
