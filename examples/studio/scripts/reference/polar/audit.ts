// Independent file audit for the full-resolution R4 comparison. This is
// intentionally separate from the fast tests and from the display study.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodePfm, layers } from '../../../../../packages/reference/src/film'
import { frame, polarRelay } from '../../../polar-relay/reference/station'
import { sha256 } from '../../../../../scripts/reference/record'
import { workerHash, type StationRecord } from './record'
import { out, snapshot } from './render'

const source = snapshot(polarRelay())
const path = join(out, 'path')
const available = readdirSync(path)
  .sort()
  .reverse()
  .flatMap((id) => {
    const dir = join(path, id)
    if (!existsSync(join(dir, 'stats.json'))) return []
    const stats: StationRecord = JSON.parse(readFileSync(join(dir, 'stats.json'), 'utf8'))
    if (
      stats.mode !== 'path' ||
      stats.width !== frame.width ||
      stats.height !== frame.height ||
      stats.code.source !== source.tracer ||
      stats.code.polar !== source.geometry ||
      !stats.jobs ||
      (stats.jobs > 1 && stats.code.worker !== workerHash()) ||
      stats.sceneHash !== source.scene ||
      stats.seed !== 7 ||
      stats.spp !== 64 ||
      stats.exposure !== 0
    )
      return []
    return [{ dir, stats }]
  })

const diagnostics = ['depth', 'normal', 'material']
const files = [
  'scene.json',
  ...[...layers, ...diagnostics].flatMap((label) => [
    label + '.pfm',
    (label === 'radiance' ? 'preview' : label) + '.png',
  ]),
].sort()
function verified(sampling: 'uniform' | 'spatial', parallel: boolean) {
  const run = available.find(
    ({ stats }) => stats.sampling === sampling && (parallel ? (stats.jobs ?? 1) > 1 : stats.jobs === 1),
  )
  assert.ok(
    run,
    'Missing current 64 spp, seed 7, 0 EV run for ' +
      sampling +
      (parallel ? ' (parallel)' : ' (serial)'),
  )
  const { dir, stats } = run
  assert.equal(stats.nonFinite, 0)
  assert.ok(stats.maxPassError <= 1e-10 && stats.renderMs > 0)
  assert.equal(stats.rays.camera, frame.width * frame.height * stats.spp)
  assert.deepEqual(Object.keys(stats.files).sort(), files)
  for (const name of files)
    assert.equal(sha256(readFileSync(join(dir, name))), stats.files[name], dir + '/' + name)
  assert.equal(sha256(readFileSync(join(dir, 'scene.json'), 'utf8').trimEnd()), source.scene)
  return run
}

function additivity(dir: string) {
  // The encoder rounds each of the four layers independently to float32.
  const [total, direct, indirect, emission] = layers.map((name) => {
    const image = decodePfm(readFileSync(join(dir, name + '.pfm')))
    assert.equal(image.width, frame.width)
    assert.equal(image.height, frame.height)
    return image.rgb
  })
  let maxRelativeError = 0
  for (let i = 0; i < total.length; i++) {
    const sum = direct[i] + indirect[i] + emission[i]
    maxRelativeError = Math.max(
      maxRelativeError,
      Math.abs(sum - total[i]) / Math.max(1, Math.abs(total[i])),
    )
  }
  assert.ok(maxRelativeError <= 2 ** -22)
  return maxRelativeError
}

const single = verified('spatial', false),
  tiled = verified('spatial', true),
  uniform = verified('uniform', true)
assert.deepEqual(single.stats.rays, tiled.stats.rays)
for (const name of files) {
  const bytes = readFileSync(join(tiled.dir, name))
  assert.ok(bytes.equals(readFileSync(join(single.dir, name))), 'Parallel output differs for ' + name)
  if (['direct', 'indirect', 'radiance', 'preview'].includes(name.split('.')[0])) continue
  assert.ok(bytes.equals(readFileSync(join(uniform.dir, name))), 'Light selection changed ' + name)
}
assert.notEqual(uniform.stats.files['radiance.pfm'], tiled.stats.files['radiance.pfm'])
for (const key of ['camera', 'bounce', 'maxScatter', 'rouletteTerminations'] as const)
  assert.equal(uniform.stats.rays[key], tiled.stats.rays[key])
const result = {
  scene: source.scene,
  tracer: source.tracer,
  geometry: source.geometry,
  identicalFiles: files.length,
  wallTimeRatio: single.stats.renderMs / tiled.stats.renderMs,
  maxScaledPfmError: { spatial: additivity(tiled.dir), uniform: additivity(uniform.dir) },
  runs: [single, tiled, uniform].map(({ stats }) => stats),
  pass: true,
}
writeFileSync(join(out, 'audit.json'), JSON.stringify(result, null, 2) + '\n')
console.log(
  'Verified',
  result.identicalFiles,
  'identical serial/parallel files, maximum scaled PFM error',
  result.maxScaledPfmError,
)
