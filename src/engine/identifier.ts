import { z } from 'zod'

export const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
