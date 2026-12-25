// Path trace the Polar Relay frame. Each run keeps its own folder.
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { fields, flags, positive, runFolder } from '../../../../../scripts/reference/options'
import { frame, polarRelay } from '../../../polar-relay/reference/station'
import { recordStation } from './record'

const { values } = parseArgs({ options: { ...flags, jobs: { type: 'string' } } })
const aspect = frame.width / frame.height
values.width ??= String(values.height ? Math.round(Number(values.height) * aspect) : frame.width)
values.height ??= String(Math.round(Number(values.width) / aspect))
const { spp, exposure, jobs, ...options } = z
  .strictObject({
    ...fields({ spp: 1, sampling: 'spatial' }),
    jobs: positive.refine((n) => n <= 8, 'Expected 1 to 8 workers').optional(),
  })
  .parse(values)
if (Math.abs(options.width - options.height * aspect) > aspect / 2)
  throw new Error('Polar Relay uses a 1620 × 929 frame. Specify just --width or --height.')

const parallel = options.width * options.height * spp >= 1_000_000
const workers = jobs ?? (parallel ? Math.min(6, Math.max(1, availableParallelism() - 1)) : 1)
const out = runFolder('polar-relay', options.mode)
await recordStation(polarRelay(), options, spp, exposure, out, workers)
console.log(join(out, 'preview.png'))
