import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { empty, walkway } from '../src/reference/fixtures'
import { modes } from '../src/reference/integrator'
import { record } from './reference/record'

const { values } = parseArgs({
  options: {
    scene: { type: 'string', default: 'walkway' },
    mode: { type: 'string', default: 'path' },
    width: { type: 'string', default: '320' },
    height: { type: 'string', default: '180' },
    seed: { type: 'string', default: '7' },
    spp: { type: 'string', default: '64' },
    exposure: { type: 'string', default: '0' },
  },
})
const uint = z.string().regex(/^\d+$/).transform(Number).pipe(z.int().min(0).max(0xffffffff))
const positive = uint.refine((n) => n > 0)
const { scene, spp, exposure, ...options } = z
  .strictObject({
    scene: z.enum(['empty', 'walkway', 'black-floor']),
    mode: z.enum(modes),
    width: positive,
    height: positive,
    seed: uint,
    spp: positive,
    exposure: z.string().trim().min(1).transform(Number).pipe(z.number().min(-32).max(32)),
  })
  .parse(values)

const id = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8)
const out = join('artifacts', 'reference', scene, options.mode, id)
const input = scene === 'empty' ? empty() : scene === 'black-floor' ? walkway([0, 0, 0]) : walkway()
record(input, options, [spp], exposure, out)
console.log(join(out, 'preview.png'))
