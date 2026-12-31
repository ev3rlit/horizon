// Pin the authoring inputs, not a GPU output. Run from the repository root with --import tsx.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import * as offline from '@everlight/rendering/offline'
import * as tracing from '@everlight/rendering/tracing'
import * as scan from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import * as native from '../../../../../../examples/rendering/spatial-scan/native.ts'

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'))
const previous = readFileSync(
  new URL('../../evidence/01/inputs/observations.jsonl', import.meta.url),
  'utf8',
)
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
const nativeViews = read('../../../offline-path-tracing/fixtures/02/native.json').views
const rows = [
  ['tower-fhd', 0, false, [1080, 1920], 'gain', 1, 0],
  ['basin-fhd', 1, false, [1920, 1080], 'sunSide', 1, -1],
  ['tower', 0, false, [1280, 1920], 'gain', 1, 0],
  ['basin', 1, false, [2582, 1080], 'sunSide', 1, -1],
  ['detail', 1, true, [1400, 1960], 'seam', 6500, 0],
]
const matrix = {
  schema: 'lighting.observations.1',
  hz: 60,
  frames: 720,
  segments: ['cold', 'revisit', 'edit', 'undo'],
  still: { time: 7.68, travel: 0 },
  views: [],
}
for (const [index, [id, shot, detail, size, field, on, off]] of rows.entries()) {
  const evidence = previous[index]
  assert.deepEqual(size, evidence.size)
  if (index >= 2) {
    assert.deepEqual(native.scanSizes[index - 2], size)
    assert.deepEqual(nativeViews[index - 2].size, size)
    assert.equal(nativeViews[index - 2].detail, detail)
  }
  const at = (value) => ({ size, detail, [field]: value })
  const original = scan.scanFrame(shot, { ...at(on), ...matrix.still })
  const edited = scan.scanFrame(shot, { ...at(off), ...matrix.still })
  const { scene, options } = offline.captureFrame(original)
  assert.equal(original.sourceKey, evidence.stillSource)
  assert.equal(original.viewKey, evidence.stillView)
  assert.equal(edited.sourceKey, evidence.editSource)
  assert.equal(edited.viewKey, evidence.stillEditView)
  assert.equal(field, evidence.key)
  assert.equal(original.sourceKey === edited.sourceKey, field === 'gain')
  assert.equal(original.time, matrix.still.time)
  assert.equal(edited.time, matrix.still.time)
  const play = scan.scanPlayback()
  function sequence(value) {
    const keys = new Set(),
      hash = createHash('sha256')
    for (let frame = 0; frame < matrix.frames; frame++) {
      const time = frame / matrix.hz
      const f = play(shot, { ...at(value), frame, time, travel: Math.sin((Math.PI * time) / 12) })
      assert.equal(f.sourceKey, value === on ? original.sourceKey : edited.sourceKey)
      tracing.verifyGrid(size, ...f.size, 'observation')
      assert.equal(f.time, time)
      // The playback index belongs to the driver. FixedFrame stores time and viewKey.
      keys.add(f.viewKey)
      hash.update(JSON.stringify([frame, f.time, f.sourceKey, f.viewKey]) + '\n')
    }
    assert.equal(keys.size, matrix.frames)
    return hash.digest('hex')
  }
  const tracks = [on, on, off, on].map(sequence)
  assert.deepEqual(tracks, [tracks[0], tracks[0], tracks[2], tracks[0]])
  assert.notEqual(tracks[0], tracks[2])
  matrix.views.push({
    id,
    shot,
    detail,
    size,
    field,
    values: [on, on, off, on],
    source: [original.sourceKey, edited.sourceKey],
    stillView: [original.viewKey, edited.viewKey],
    motion: [tracks[0], tracks[2]],
    sky: options.sky,
    sun: scene.world.lights[0],
    heights: options.heights,
    environment: scene.world.environment,
    cutouts: scene.world.surfaces
      .filter((s) => s.alphaCutoff !== undefined)
      .map((s) => [s.id, s.alphaCutoff]),
    exposure: [scene.camera.aperture, scene.camera.iso, scene.camera.shutter],
    roi: index < 2 ? {} : nativeViews[index - 2].roi,
  })
}
if (process.argv[2] === '--print') console.log(JSON.stringify(matrix, null, 2))
else {
  assert.deepEqual(matrix, read('observations.json'))
  console.log(
    'H0: five originals and edits, 14,400 timed observations, nine regions and 01 source keys match. No render.',
  )
}
