// Reopen the public CLI's full-size film bundles. Tie their linear samples to the
// stored comparison regions and their central rays to the 64 SPP edit session.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { verifyFilm } from '@everlight/rendering/offline/node'
import { digest, read, zones, load64 } from './metrics.mjs'
const [root, output, older] = process.argv.slice(2)
const evidence = join(root, 'evidence')
const edits = JSON.parse(readFileSync(join(evidence, 'edits.json')))
const { still, views } = read('shots')
const spp = 16
const snapshots = {}
const rows = readFileSync(join(root, 'stills.log'), 'utf8')
  .trim()
  .split('\n')
  .map((row) => JSON.parse(row))
assert.equal(rows.length, 3)
for (const [i, name] of ['structure', 'desert', 'detail'].entries()) {
  const folder = resolve(root, 'still', name)
  const current = verifyFilm(folder)
  const { width, height, files, key } = current
  const baseline = edits[name].original
  assert.equal(key, baseline.key)
  assert.deepEqual([width, height], views[i].size)
  const { manifest, image, ...row } = rows.find((x) => x.view === name)
  assert.equal(resolve(manifest), join(folder, 'result.json'))
  assert.equal(resolve(image), join(folder, current.preview))
  assert.equal(row.paths, width * height * spp)
  assert.equal(row.spp, spp)
  assert.equal(row.mode, 'still')
  assert.equal(row.written, 1)
  assert.equal(row.reused, 0)
  assert.equal(current.maxPassError, row.maxPassError)
  assert(current.maxPassError <= 1e-12)
  const meta = Object.fromEntries(files.map((f) => [f.name, f]))
  for (const k of ['instance', 'depth', 'normal']) assert.equal(meta[k].digest, baseline.hashes[k])
  assert.equal(meta.counts.digest, digest(new Uint32Array(width * height).fill(spp)))
  const pixels = Object.values(zones(name)).flat()
  const raw = new Float64Array(pixels.length * 9)
  for (const [j, k] of ['emission', 'direct', 'indirect'].entries()) {
    const channel = load64(join(folder, meta[k].digest + '.bin'))
    for (const [n, p] of pixels.entries()) raw.set(channel.subarray(p * 3, p * 3 + 3), n * 9 + j * 3)
  }
  const subset = name + '.' + still.seed + '.' + spp + '.f64'
  assert.equal(digest(raw), digest(readFileSync(join(evidence, 'grouped', subset))))
  if (older) {
    const previous = JSON.parse(readFileSync(join(older, 'still', name, 'result.json')))
    assert.equal(previous.schema, 'film.output.1')
    assert.notEqual(current.key, previous.key)
    assert.equal(current.preview, previous.preview)
    assert.deepEqual(current.files, previous.files)
    for (const { digest: d } of previous.files)
      assert.equal(digest(readFileSync(join(older, 'still', name, d + '.bin'))), d)
    assert.equal(
      digest(readFileSync(join(older, 'still', name, previous.preview))) + '.png',
      previous.preview,
    )
  }
  snapshots[name] = { row, publication: current, subset, pixels: pixels.length, sha256: digest(raw) }
  console.log(name, key, pixels.length, files.length, current.preview)
}
writeFileSync(output, JSON.stringify(snapshots, null, 2) + '\n')
