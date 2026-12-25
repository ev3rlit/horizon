import { randomUUID } from 'node:crypto'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { empty, walkway } from '../src/reference/fixtures'
import { modes } from '../src/reference/integrator'
import { frame, polarRelay } from '../examples/studio/polar-relay/reference/station'
import { record } from './reference/record'

const { values } = parseArgs({
  options: {
    scene: { type: 'string', default: 'walkway' },
    mode: { type: 'string', default: 'path' },
    width: { type: 'string' },
    height: { type: 'string' },
    seed: { type: 'string', default: '7' },
    spp: { type: 'string' },
    jobs: { type: 'string' },
    sampling: { type: 'string' },
    exposure: { type: 'string', default: '0' },
  },
})
const uint = z.string().regex(/^\d+$/).transform(Number).pipe(z.int().min(0).max(0xffffffff))
const positive = uint.refine((n) => n > 0)
const polar = values.scene === 'polar-relay'
const aspect = frame.width / frame.height
if (polar) {
  values.width ??= String(values.height ? Math.round(Number(values.height) * aspect) : frame.width)
  values.height ??= String(Math.round(Number(values.width) / aspect))
}
const { scene, spp, exposure, jobs, ...options } = z
  .strictObject({
    scene: z.enum(['empty', 'walkway', 'black-floor', 'polar-relay']),
    mode: z.enum(modes),
    width: positive.default(320),
    height: positive.default(180),
    seed: uint,
    spp: positive.default(polar ? 1 : 64),
    jobs: positive.refine((n) => n <= 8, 'Expected 1 to 8 workers').optional(),
    sampling: z.enum(['uniform', 'spatial']).default(polar ? 'spatial' : 'uniform'),
    exposure: z.string().trim().min(1).transform(Number).pipe(z.number().min(-32).max(32)),
  })
  .parse(values)

if (polar && Math.abs(options.width - options.height * aspect) > aspect / 2)
  throw new Error('Polar Relay uses a 1620 × 929 frame. Specify just --width or --height.')

const id = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8)
const out = join('artifacts', 'reference', scene, options.mode, id)
const station = polar ? polarRelay() : undefined
const input =
  station?.scene ??
  (scene === 'empty' ? empty() : scene === 'black-floor' ? walkway([0, 0, 0]) : walkway())
const parallel = polar && options.width * options.height * spp >= 1_000_000
const workers = jobs ?? (parallel ? Math.min(6, Math.max(1, availableParallelism() - 1)) : 1)
await record(input, options, [spp], exposure, out, station, workers)
console.log(join(out, 'preview.png'))
