// Separate the pre-existing long height wave from the authored relief. The
// 128 replay provides an independent identity check for all three coordinates.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { bakeMaterial, materialPrimitives, materialSource } from '@everlight/rendering/material'
import { heightBand } from '../../../../../examples/rendering/materials/catalog/art'
import { catalogEntry } from '../../../../../examples/rendering/materials/catalog/index'
import { read, hash, readCandidate } from '../improvement/reference.mjs'
import { scope, summary, original, readGraph } from './prior.mjs'
const library = materialSource({ functions: materialPrimitives, definitions: [] })
const [prev, folder, part, count, ...only] = process.argv.slice(2)
const dir = join(folder, 'waves'),
  base = join(prev, 'native/after-graphs')
mkdirSync(dir, { recursive: true })
let done = 0
for (const [i, id] of [...scope(base).keys()].entries()) {
  if (i % +count !== +part || (only.length && !only.includes(id))) continue
  const path = join(dir, id)
  const old = original.get(id)
  const key = old.samples[1].key
  if (existsSync(path + '.json')) {
    const r = read(path + '.json')
    assert.deepEqual([r.key, r.sha], [key, hash(readFileSync(path + '.bin'))])
    continue
  }
  const definition = readGraph(join(base, id + '.json'), key).definitions.at(-1)
  const { seed, direction } = definition.inputs
  const entry = catalogEntry(id),
    { gain, amplitudeM, datumM } = entry.adjustment!
  const wave = heightBand(entry, seed.default, direction.default)
  const result = library.resolve({
    id: 'wave',
    body: {
      version: 1,
      compose: [
        ...wave,
        {
          use: 'surface@1',
          options: {
            as: 'band',
            depthM: 2,
            relief: { ref: 'frequency', port: 'value' },
            color: [0.5, 0.5, 0.5],
            roughness: 0.5,
          },
        },
      ],
    },
    out: { ref: 'band', port: 'value' },
  })
  if (!result.ok) throw Error(JSON.stringify(result.error))
  const { width, height, extentM } = old
  const data = new Float32Array(128 * 128 * 3 * 5)
  const prior = summary.get(id)
  const { tile: reference, meta } = readCandidate(prev, prior.stage, id)
  assert.equal(meta.sha256, prior.raw)
  const { tile: substrate } = readCandidate(prev, 'structure', id)
  const centered = (p: typeof substrate, i: number) =>
    p.planes[2][4 * i + 3] - 0.5 * p.planes[3][4 * i + 3]
  const waveAt = (width: number, height: number, x: number, y: number) =>
    bakeMaterial(result.value.surface, {
      width,
      height,
      extentM,
      region: { x, y, width: 128, height: 128 },
    }).planes[2]
  let cursor = 0
  const store = (p: Float32Array) => {
    for (let j = 0; j < p.length; j += 4) {
      data[cursor++] = p[j]
      data[cursor++] = p[j + 1]
      data[cursor++] = p[j + 3] - 1
    }
  }
  store(waveAt(128, 128, 0, 0))
  let dh = 0,
    ds = 0
  for (let j = 0; j < 128 * 128; j++) {
    const translated = gain * centered(substrate, j) + amplitudeM * data[3 * j + 2] + datumM
    dh = Math.max(dh, Math.abs(translated - centered(reference, j)))
    for (let k = 0; k < 2; k++) {
      const pred = gain * substrate.planes[2][4 * j + k] + amplitudeM * data[3 * j + k]
      ds = Math.max(ds, Math.abs(pred - reference.planes[2][4 * j + k]) / (1 + Math.abs(pred)))
    }
  }
  assert.ok(dh < 1e-5 && ds < 1e-5, id + ' ' + dh + ' ' + ds)
  for (const fy of [0.25, 0.75])
    for (const fx of [0.25, 0.75])
      store(waveAt(width, height, Math.floor(fx * width) - 64, Math.floor(fy * height) - 64))
  assert.equal(cursor, data.length)
  writeFileSync(path + '.bin', data)
  writeFileSync(
    path + '.json',
    JSON.stringify({ id, key, sha: hash(data), gain, amplitudeM, datumM, dh, ds }) + '\n',
  )
  if (++done % 20 === 0) console.log(part, done, id)
}
console.log('done', done)
