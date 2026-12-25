// Use the native pixels from examples/studio/tests/grass-leaves.mjs. Each row changes
// just one setting and crops the same rectangle from both captures.
import { PNG } from 'pngjs'
import { readFile, writeFile } from 'node:fs/promises'

const dir = 'artifacts/matterhorn/webgpu/leaves/'
const phases = ['original', 'folded', 'light', 'dry', 'complete']
const crops = [
  ['vein', 578, 174],
  ['rim', 375, 64],
  ['underleaf', 0, 128],
  ['fallen', 318, 92],
]
const gap = 6
const width = 620
const height = 310
const plate = new PNG({ width: width * 2 + gap, height: (height + gap) * crops.length - gap })
plate.data.fill(0)
for (let i = 3; i < plate.data.length; i += 4) plate.data[i] = 255
for (const [i, [id, x, y]] of crops.entries()) {
  for (const j of [0, 1]) {
    const capture = PNG.sync.read(await readFile(dir + phases[i + j] + '-' + id + '.png'))
    PNG.bitblt(capture, plate, x, y, width, height, j * (width + gap), i * (height + gap))
  }
}
await writeFile(dir + 'steps.png', PNG.sync.write(plate))
