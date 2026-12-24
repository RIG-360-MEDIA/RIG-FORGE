/** The one kind of rule the page can write: for this action, this senior must say yes. */
import { z } from 'zod'

export const ruleAsk = z.object({ tool: z.string().min(1).max(60), action: z.string().min(1).max(60), userId: z.string().min(1).max(100).nullable(), seniorUserId: z.string().min(1).max(100) }).strict()
