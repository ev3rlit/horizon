// Validate this round's actual images after packaging, including the channels not visible at first.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { maps } from './maps.mjs'
const dir = process.argv[2]
const page = readFileSync(join(dir, 'blind/index.html'), 'utf8')
const block = page.match(/<script id="payload"[^>]*>([^<]+)<\/script>/)[1]
const data = JSON.parse(block)
const { ids } = JSON.parse(readFileSync(join(dir, 'private/assignment.json')))
const { reference, conditions } = JSON.parse(readFileSync(join(dir, 'private/frozen.json')))
assert.equal(Object.keys(ids).length, conditions.length)
assert.deepEqual(Object.keys(data), ['ref', ...Object.keys(ids)])
assert.ok(page.includes(reference.name))
assert.ok(
  !/gpt-6|astra|terra |luna |sol[ -]|\.jsonl|file:\/\/|https?:\/\/|private\//i.test(
    page.replace(block, ''),
  ),
)
const seen = new Set()
let maxChannelMAE = 0
for (const [label, views] of Object.entries(data)) {
  assert.equal(Object.keys(views).length, 16)
  const folder = label === 'ref' ? 'reference' : ids[label] + '/maps'
  for (const side of [512, 1024]) {
    const prepared = maps(join(dir, 'private', folder, side + '-0.f32'))
    for (const kind of [
      'diffuse',
      'directional',
      'hdri',
      'oblique',
      'normal',
      'color',
      'roughness',
      'height',
    ]) {
      const name = side + '-' + kind
      const buf = Buffer.from(views[name], 'base64')
      assert.equal(buf.readUInt32LE(4), buf.length - 8)
      const channel = ['height', 'roughness', 'normal', 'color'].includes(kind)
      assert.equal(buf.toString('ascii', 12, 16), channel ? 'VP8L' : 'VP8 ')
      seen.add(createHash('sha256').update(buf).digest('hex'))
      const png = PNG.sync.read(
        execFileSync('dwebp', ['-quiet', '-o', '-', '--', '-'], {
          input: buf,
          maxBuffer: 8 * 1024 * 1024,
        }),
      )
      assert.equal(png.width, side)
      assert.equal(png.height, side)
      if (!channel) continue
      const source = prepared[kind]
      let error = 0
      for (let j = 0; j < side * side; j++) {
        for (let k = 0; k < 3; k++) {
          let value = source[source.length === side * side ? j : 3 * j + k]
          if (kind === 'height') value = 0.5 + value / reference.heightRangeM
          if (kind === 'normal') value = 0.5 + 0.5 * value
          if (kind === 'color')
            value = value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055
          const diff = Math.abs(Math.min(1, Math.max(0, value)) - png.data[4 * j + k] / 255)
          if (diff > 0.5 / 255 + 1e-8) throw Error('Channel error exceeds 8-bit rounding in ' + kind)
          error += diff
        }
      }
      const distance = error / (side * side * 3)
      assert.ok(distance <= 0.5 / 255, 'Incorrect ' + kind + ' channel')
      maxChannelMAE = Math.max(maxChannelMAE, distance)
    }
  }
}
const expected = Object.keys(data).length * 16
assert.equal(seen.size, expected, 'Duplicate preview in the reviewed set')
console.log(
  seen.size,
  'unique decodable views,',
  expected / 2,
  'channel comparisons, max channel MAE:',
  maxChannelMAE,
)
