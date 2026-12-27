/** Headless tiny calibration signal. The device integration uses the same public byte ports. */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { outputInputs, resume, type OutputJob } from '@everlight/cinematic-production/node'

const [destination, mode] = process.argv.slice(2)
const job: OutputJob = {
  schema: 'cinematic.job.1',
  destination,
  scene: 'calibration',
  source: 'take7',
  revision: '7',
  view: 'observer',
  api: 'reference',
  width: 24,
  height: 12,
  cuts: [0, 240, 1080, 1800],
  frameRange: [0, 2880],
  samples: 4,
  mux: true,
}
let first: number | undefined
let checkpoint: number | undefined
let current = 0
const r = await resume(job, {
  inputs: outputInputs({
    source: job.source,
    edit: null,
    plan: job.scene,
    assets: [],
    renderer: readFileSync(import.meta.filename),
  }),
  authorize: () => {
    if (mode === 'interrupt' && current === 2592 && existsSync(join(destination, 'frames', '2592.png')))
      process.exit(73)
    return true
  },
  warmup: (f) => {
    checkpoint = f
  },
  frame: (n) => {
    first ??= n
    current = n
    const rgb = new Uint8Array(job.width * job.height * 3)
    const pcm = new Int16Array(4000)
    for (let p = 0; p < rgb.length; p += 3) {
      rgb[p] = n & 255
      rgb[p + 1] = (n >> 8) & 255
      rgb[p + 2] = (p / 3 + n) % 256
    }
    pcm[0] = n + 1
    pcm[3999] = -n - 1
    return { rgb, pcm }
  },
})
if (!r.ok) throw Error(JSON.stringify(r))
console.log(JSON.stringify({ ...r.value, first, checkpoint }))
