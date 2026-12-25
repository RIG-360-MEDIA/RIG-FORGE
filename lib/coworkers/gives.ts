/**
 * What a tool gives back, said once: the model reads it before it chooses, and tests compare it with what really comes.
 * Only the parts worth using are named; more may come along, because services add things.
 */
import { z } from 'zod'

export const T = z.string()
export const N = z.number()
export const YES = z.boolean()
export const maybe = <S extends z.ZodType>(s: S): z.ZodNullable<S> => s.nullable()
export const all = (parts: z.ZodRawShape): z.ZodType => z.looseObject(parts)
export const list = (parts: z.ZodRawShape): z.ZodType => z.array(z.looseObject(parts))
export const ANY = z.unknown()
export const FILE = all({ file: T.describe('f1, f2 …'), name: T, bytes: N })
