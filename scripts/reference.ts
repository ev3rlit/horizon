import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { empty, walkway } from '../packages/reference/src/fixtures'
import { fields, flags, runFolder } from './reference/options'
import { record } from './reference/record'

const scenes = {
  empty: () => empty(),
  walkway: () => walkway(),
  'black-floor': () => walkway([0, 0, 0]),
}
const { values } = parseArgs({ options: { scene: { type: 'string', default: 'walkway' }, ...flags } })
const { scene, spp, exposure, ...options } = z
  .strictObject({
    scene: z.enum(['empty', 'walkway', 'black-floor']),
    ...fields({ spp: 64, sampling: 'uniform' }),
  })
  .parse(values)

const out = runFolder(scene, options.mode)
await record(scenes[scene](), options, [spp], exposure, out)
console.log(join(out, 'preview.png'))
