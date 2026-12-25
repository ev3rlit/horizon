import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { noiseTile, parseWorld, type Pose } from '../src/engine/index'
import { soundField, windField, wrapSamples } from '../examples/studio/player/sound-field'
import sources from '../examples/studio/assets/field-audio/sources.json' with { type: 'json' }

test('Audio samples the moving grass texture across both sides of its repeat seam', () => {
  const seed = 6284
  const texels = noiseTile(seed)
  const read = (i: number, j: number) => texels[4 * ((i & 511) + (j & 511) * 512)] / 255
  for (const [u, v] of [
    [0, 0],
    [1, 1],
    [0.00031, -0.413],
    [-10.171, 43.699],
    [420.001, -172.1],
  ]) {
    const x = u * 512 - 0.5,
      z = v * 512 - 0.5,
      i = Math.floor(x),
      j = Math.floor(z),
      s = x - i,
      t = z - j
    const expected =
      read(i, j) * (1 - s) * (1 - t) +
      read(i + 1, j) * s * (1 - t) +
      read(i, j + 1) * (1 - s) * t +
      read(i + 1, j + 1) * s * t
    assert.ok(Math.abs(windField(u, v, seed) - expected) < 1e-12)
  }
})

const norway = parseWorld(readFileSync('examples/studio/worlds/08-romsdalen.json', 'utf8'))
const swiss = parseWorld(readFileSync('examples/studio/worlds/07-jungfrau.json', 'utf8'))
const pose: Pose = { eye: [0, 1.7, 0], target: [0, 1.7, -1], fov: 44 }
function bank(start: number, shelter = 0) {
  const bed = (x: number, z: number) => {
    assert.ok(Math.max(Math.abs(x), Math.abs(z)) <= 16000)
    return x < start ? 0.2 : -1
  }
  return {
    bed,
    probe: (x: number, z: number) => ({ bed: bed(x, z), slope: 0, vertices: [], span: 1, shelter }),
  }
}
test('Listener turns, river proximity, shelter and dry land follow the surveyed triangles', () => {
  const a = soundField(norway, bank(2), pose, 3)
  const b = soundField(norway, bank(2), { ...pose, target: [0, 1.7, 1] }, 3)
  assert.ok(a.pan > 0 && a.pan === -b.pan)
  assert.equal(a.water, b.water)
  const far = soundField(norway, bank(28), pose, 3)
  assert.ok(a.water > far.water && far.water > 0 && a.cutoff > far.cutoff)
  assert.ok(a.wind > soundField(norway, bank(2, 1), pose, 3).wind)
  assert.equal(soundField(norway, bank(78), pose, 3).water, 0)
  assert.equal(soundField(swiss, bank(1), pose, 3).water, 0)
  assert.equal(soundField(norway, bank(0), { ...pose, eye: [0, 80, 0] }, 3).water, 0)
  const still = structuredClone(norway)
  still.environment.wind = 0
  assert.equal(soundField(still, bank(1), pose, 3).wind, 0)
  for (const x of [-16000, 16000, 17223]) {
    const sample = soundField(norway, bank(0), { ...pose, eye: [x, 2, 0], target: [x, 12, 0] }, 1)
    assert.ok(Object.values(sample).every(Number.isFinite))
    assert.equal(sample.pan, 0)
  }
})

test('Equal-power seam crosses consecutive original samples after resampling', () => {
  const source = new Float32Array(96000)
  for (let k = 0; k < source.length; k++) source[k] = Math.sin((3.984 * k) / 41)
  for (const overlap of [693, 4096, 41001]) {
    const loop = new Float32Array(source.length - overlap)
    wrapSamples(source, loop)
    assert.equal(loop[0], source[overlap])
    assert.equal(loop.at(-1), source[overlap - 1])
    assert.equal(loop[loop.length - overlap], source[loop.length])
    assert.ok(loop.every(Number.isFinite))
  }
  assert.throws(() => wrapSamples(source, source), /겹침/)
})

test('Audio excerpts keep their credits, original fingerprints and shipped content digests', () => {
  const credits = readFileSync('examples/studio/assets/field-audio/NOTICE.txt', 'utf8')
  assert.deepEqual(
    sources.map((r) => r.key),
    ['wind', 'water'],
  )
  for (const source of sources) {
    assert.ok(credits.includes(source.title) && credits.includes(source.source))
    assert.equal(new URL(source.source).hostname, 'www.nps.gov')
    assert.match(source.original, /^[a-f0-9]{64}$/)
    const bytes = readFileSync('examples/studio/assets/field-audio/' + source.key + '.ogg')
    assert.equal(bytes.subarray(0, 4).toString(), 'OggS')
    assert.equal(createHash('sha256').update(bytes).digest('hex'), source.sha256)
  }
})
