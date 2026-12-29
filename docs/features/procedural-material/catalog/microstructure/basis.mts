import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { runGrids, gridClient } from '../improvement/grid-transport.mts'
import { compileObserver } from '../improvement/observer-program.mjs'
import { read, hash } from '../improvement/reference.mjs'
import { catalogRevision } from '../../../../../examples/rendering/materials/catalog/index'
import { original, spectra, scope } from './prior.mjs'
const [base, dest, ...only] = process.argv.slice(2)
const root = resolve(dest),
  dir = join(root, 'jobs/basis'),
  output = join(root, 'basis')
const folder = resolve(base, 'native/after-graphs')
const selected = scope(folder)
const { proc, observer, bytes } = await compileObserver(
  fileURLToPath(new URL('basis-worker.mts', import.meta.url)),
  true,
)
mkdirSync(dir, { recursive: true })
mkdirSync(output, { recursive: true })
writeFileSync(join(dir, 'assess.cjs'), bytes)
const jobs = []
for (const [id, roles] of selected) {
  if (only.length && !only.includes(id)) continue
  const old = original.get(id)
  const { width, height, extentM, browser, script, sourceHash, basisHash } = old
  assert.equal(script, hash(gridClient))
  const { raw: frozen, digest, key, backend } = old.samples[1]
  assert.equal(backend, 'webgpu')
  const path = join(folder, id + '.json')
  const file = join(output, id + '.json')
  const record = {
    id,
    roles,
    width,
    height,
    extentM,
    sourceHash,
    basisHash,
    revision: catalogRevision,
    observer,
    plates: [{ backend, side: 'before', key, digest, path }],
  }
  if (existsSync(file)) {
    const saved = read(file)
    const { samples, transfer, ...meta } = saved
    const { plates, ...expected } = record
    assert.deepEqual(meta, { ...expected, browser, script })
    assert.equal(transfer, 'checked')
    assert.equal(samples[0].raw, frozen)
    assert.equal(samples[0].windows, hash(readFileSync(join(output, id + '.bin'))))
    continue
  }
  const { luma, normal } = spectra.get(id).samples[1]
  jobs.push({ record, output, frozen, usable: !old.source.negativeZ, old: { luma, normal } })
}
assert.ok(only.every((id) => selected.has(id)))
console.log('baseline', jobs.length, 'remaining', observer)
await runGrids({ root, dir, proc, jobs })
