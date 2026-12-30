// Produce one portable, network-free page from nine measured or verified PNGs.
// Pass the 04 benchmark root containing cpu/, plates/ and plates.json.
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { shots, names, checkCpu, assess, criteria } from './evaluate.mjs'
const [root, out] = process.argv.slice(2)
const read = (file) => JSON.parse(readFileSync(join(root, file)))
const fingerprints = read('plates.json')
const view = names.map((name, index) => {
  const rows = [0, 1, 2, 3].map((round) => checkCpu(root, name, round))
  const rollup = assess('cpu', name, rows)
  const { size, roi } = shots.views[index]
  const prefixes = read('cpu/0-' + name + '.json').prefixes
  const frames = prefixes.map(({ count, errors }) => {
    const bytes = readFileSync(join(root, 'plates', name + '-' + count + '.png'))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), fingerprints[name][count].png)
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], size)
    return {
      count,
      errors,
      seconds: rollup.values['samples' + count + 'S'].median,
      image: 'data:image/png;base64,' + bytes.toString('base64'),
    }
  })
  return { name, size, roi, frames }
})
const page = readFileSync(new URL('inspect.html', import.meta.url), 'utf8')
const data = JSON.stringify({
  view,
  limits: criteria.statistics,
  seconds: shots.still.seconds,
  seed: shots.still.seed,
})
assert.equal(page.split('<!--DATA-->').length, 2)
writeFileSync(
  out,
  page.replace('<!--DATA-->', () => data),
)
