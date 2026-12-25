import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { modes } from '../../packages/reference/src/integrator'

/** Command line flags that every reference render understands. */
export const flags = {
  mode: { type: 'string', default: 'path' },
  width: { type: 'string' },
  height: { type: 'string' },
  seed: { type: 'string', default: '7' },
  spp: { type: 'string' },
  sampling: { type: 'string' },
  exposure: { type: 'string', default: '0' },
} as const

const uint = z.string().regex(/^\d+$/).transform(Number).pipe(z.int().min(0).max(0xffffffff))
export const positive = uint.refine((n) => n > 0)

export const fields = (defaults: { spp: number; sampling: 'uniform' | 'spatial' }) => ({
  mode: z.enum(modes),
  width: positive.default(320),
  height: positive.default(180),
  seed: uint,
  spp: positive.default(defaults.spp),
  sampling: z.enum(['uniform', 'spatial']).default(defaults.sampling),
  exposure: z.string().trim().min(1).transform(Number).pipe(z.number().min(-32).max(32)),
})

/** A new folder for each run, so an earlier render is never overwritten. */
export function runFolder(scene: string, mode: string) {
  const id = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8)
  return join('artifacts', 'reference', scene, mode, id)
}
