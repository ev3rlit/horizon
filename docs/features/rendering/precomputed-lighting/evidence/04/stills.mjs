// Fixed review of the standalone canvas. Keep separate from a complete host/edit run.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { distribution } from './picture.mjs'
const [dir, ...names] = process.argv.slice(2)
const matrix = JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json', import.meta.url)))
const rows = []
let build
for (const name of names) {
  const [api, id] = name.split('/')
  const pin = matrix.views.find((v) => v.id === id)
  const base = join(dir, ['standalone', api, id, 'still'].join('-'))
  const row = JSON.parse(readFileSync(base + '.json'))
  build ??= row.build
  assert.deepEqual(
    [row.api, row.host, row.id, row.build, row.errors, row.action],
    [api, 'standalone', id, build, [], 'still'],
  )
  assert.equal(row.images.length, 1)
  assert(!/software|llvmpipe|swiftshader/i.test(row.adapter))
  const [shot] = row.images
  assert.deepEqual(
    [shot.css, shot.size, shot.policy, shot.first, shot.key, shot.source, shot.label],
    [pin.size, pin.size, 'hybrid', 'direct', pin.stillView[0], pin.source[0], 'still'],
  )
  const bytes = readFileSync(base + '-still.png')
  assert.equal(createHash('sha256').update(bytes).digest('hex'), shot.sha256)
  const pixels = PNG.sync.read(bytes)
  assert.deepEqual([pixels.width, pixels.height], pin.size)
  const stats = { full: distribution(pixels) }
  for (const [key, rect] of Object.entries(pin.roi)) stats[key] = distribution(pixels, rect)
  rows.push({
    id,
    api,
    build,
    adapter: row.adapter,
    chrome: row.chrome,
    size: pin.size,
    sha256: shot.sha256,
    stats,
  })
}
assert(rows.length)
console.log(JSON.stringify(rows, null, 2))
