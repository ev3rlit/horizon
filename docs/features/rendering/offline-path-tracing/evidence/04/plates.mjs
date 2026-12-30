// Compare the masters to the timed prefix reads and the blinded reference.
// Build the review PNGs only after the measured run. Display changes launch no rays.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { verifyFilm } from '@everlight/rendering/offline/node'
import { png } from '@everlight/cinematic-production/node'
import { printLook } from '../../../../../../examples/rendering/spatial-scan/print-look.ts'
import {
  digest,
  load64,
  zones,
  mean,
} from '../../../../../../packages/rendering/tools/offline/metrics.mjs'
import { checkCpu, names, shots } from './evaluate.mjs'

const [root, run, out] = process.argv.slice(2)
const read = (path) => JSON.parse(readFileSync(path))
const edits = read(join(root, 'evidence/edits.json'))
const records = {}
mkdirSync(out, { recursive: true })
for (const name of names) {
  const [width, height] = shots.views[names.indexOf(name)].size
  const proof = checkCpu(run, name, 0)
  const row = read(join(run, 'cpu', '0-' + name + '.json'))
  const master = name === 'structure'
  const result = {}
  const original = edits[name].original
  const pixels = Object.values(zones(name)).flat()
  assert.deepEqual(original.frame, row.frame)
  for (const count of [16, 64, 256]) {
    let image
    const dir =
      count === 64 ? null : count === 16 ? join(root, 'still', name) : join(run, 'masters', name)
    if (dir) {
      const film = verifyFilm(dir)
      assert.equal(film.key, original.key)
      if (count === 256) assert.equal(film.publication, proof.publication)
      const byName = (key) => join(dir, film.files.find((f) => f.name === key).digest + '.bin')
      const rgb = readFileSync(byName('rgb'))
      const counts = readFileSync(byName('counts'))
      assert.equal(digest(counts), digest(new Uint32Array(width * height).fill(count)))
      const data = new Float64Array(9 * pixels.length)
      const layers = ['emission', 'direct', 'indirect'].map((key, i) => {
        const values = load64(byName(key))
        for (const [j, p] of pixels.entries()) data.set(values.subarray(3 * p, 3 * p + 3), 9 * j + 3 * i)
        return values
      })
      const radiance = load64(byName('radiance'))
      for (let i = 0; i < radiance.length; i++)
        assert(radiance[i] === layers[0][i] + layers[1][i] + layers[2][i])
      assert.equal(digest(data), row.prefixes.find((p) => p.count === count).sha256)
      const standard = png(rgb, width, height)
      assert.equal(digest(standard) + '.png', film.preview)
      image = master
        ? standard
        : png(printLook({ width, height, radiance, emission: layers[0] }, 1 / 2048), width, height)
      const variance = load64(byName('variance'))
      if (count === 256) assert.equal(mean(variance), proof.values.variance)
      result[count] = {
        publication: film.publication,
        prefix: digest(data),
        standard: film.preview,
        meanVariance: mean(variance),
      }
    } else {
      const suffix = master ? '-original.png' : '-original-print.png'
      image = readFileSync(join(root, 'edits', name + suffix))
      assert.equal(digest(image), original.warm ?? original.image)
      result[count] = { key: original.key, linear: original.hashes.radiance }
    }
    assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], [width, height])
    result[count].png = digest(image)
    writeFileSync(join(out, name + '-' + count + '.png'), image)
  }
  records[name] = result
}
console.log(JSON.stringify(records, null, 2))
