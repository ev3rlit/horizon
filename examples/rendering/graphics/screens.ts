/** Export the strongest improvement and regression on the frozen reveal mask.
 * This reads only completed display captures. No draw, scaling or tone mapping. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { PNG } from 'pngjs'
import { digest, load } from './freeze'
import { neighbourhood } from './exposure'
import { file, readCapture } from './series'
import { settings } from './route'

const height = process.argv[2] === '1080' ? 1080 : 720
const mode = height === 1080 ? 'taa' : 'temporal'
const { width } = settings(height, mode)
const { input, frames } = load(height)
const out = join('docs/features/graphics/v1/measurements/frames', height === 1080 ? 'taa' : '')
const captures = [
  ['native', 'baseline', 'reference'],
  [mode, 'baseline', 'before'],
  [mode, height === 1080 ? 'boundedTaa' : 'surface', 'after'],
] as const
const sources = captures.map(([mode, version, name]) => ({
  name,
  root: file('webgpu', height, mode, 'capture', version) + '.frames',
  pixels: readCapture('webgpu', height, mode, input, version).data.pixels,
}))

const differences = frames.flatMap(({ reveals, seq }, i) =>
  reveals.map(([pixel, object, age], j) => {
    const [reference, before, after] = sources.map((source) => source.pixels[i].values.reveals[j])
    return {
      i,
      seq,
      pixel,
      object,
      age,
      reference,
      before,
      after,
      change: Math.abs(after - reference) - Math.abs(before - reference),
    }
  }),
)
differences.sort((a, b) => a.change - b.change)
mkdirSync(out, { recursive: true })
for (const example of [differences[0], differences.at(-1)!]) {
  const { i, seq, pixel } = example
  const x = pixel % width,
    y = Math.floor(pixel / width)
  console.log({ ...example, x, y, kind: neighbourhood(height, mode, seq, pixel) })
  for (const { name, pixels, root } of sources) {
    const raw = gunzipSync(readFileSync(join(root, seq + '.gz')))
    if (pixels[i].seq !== seq || raw.length !== width * height * 3 || digest(raw) !== pixels[i].digest)
      throw Error('Different pixels for ' + name)
    const data = new PNG({ width, height })
    for (let j = 0, k = 0; j < raw.length;) {
      data.data[k++] = raw[j++]
      data.data[k++] = raw[j++]
      data.data[k++] = raw[j++]
      data.data[k++] = 255
    }
    const png = PNG.sync.write(data, { colorType: 2 })
    if (!PNG.sync.read(png).data.equals(data.data)) throw Error('PNG changed the frame')
    writeFileSync(join(out, seq + '-' + name + '.png'), png)
  }
}
