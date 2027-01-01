/** Per-pass TAP, temporal diagnostics and native linear-buffer acceptance.
 * Preserve input, four-channel hashes and comparison tables. Regenerate the
 * 32 MiB captures using quality.sh instead of counting them as display data. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { apis, archive, passes } from './archive'
import { sha } from '../radiance-continuous-ledger'
const [dir, out] = process.argv.slice(2)
const reference = JSON.parse(
  readFileSync('docs/features/virtualized-radiance/screen-film-03.json', 'utf8'),
)
const records = archive(
  dir,
  passes.flatMap((i) => ['cpu-' + i + '.tap', 'gpu-' + i + '.tap', 'film-' + i + '.json']),
)
const tests = (kind: string, i: number) => {
  const tap = records.get(kind + '-' + i + '.tap')
  const metric = (code: string) => {
    const counts = tap.split('\n').filter((line) => line.startsWith('# ' + code + ' '))
    assert.equal(counts.length, 1)
    const value = Number(counts[0].split(' ')[2])
    assert(Number.isSafeInteger(value))
    return value
  }
  const count = metric('tests')
  assert(count > 0 && count === metric('pass'))
  for (const key of ['fail', 'cancelled', 'skipped', 'todo']) assert.equal(metric(key), 0)
  const names = tap.split('\n').filter((x) => /^\s*ok \d+ - /.test(x))
  const labels = [
    'F01',
    'F02',
    'F03',
    'F04',
    'T01',
    'T02',
    'T03',
    'T04',
    'T05',
    'T06',
    'T07',
    'T08',
    'T09',
    'T10',
    'G01',
    'G02',
    'G03',
    'R01',
    'S03',
  ]
  const hits = Object.fromEntries(
    labels.map((k) => [k, names.filter((line) => line.includes(k)).length]),
  )
  return { count, hash: sha(tap), hits }
}
const inputs = new Set<string>(),
  data = passes.map((trial) => {
    const cpu = tests('cpu', trial),
      gpu = tests('gpu', trial)
    for (const id of Object.keys(cpu.hits)) assert(cpu.hits[id] + gpu.hits[id] > 0, id)
    const diagnostics = records
      .get('gpu-' + trial + '.tap')
      .split('\n')
      .filter((x) => x.startsWith('# {"api":') && x.includes('"giMax":'))
      .map((x) => JSON.parse(x.slice(2)))
    assert.equal(diagnostics.length, 2)
    const f = JSON.parse(records.get('film-' + trial + '.json'))
    assert.deepEqual(f.input, reference.input)
    assert.deepEqual(f.reference, reference.reference)
    assert(f.width === 1920 && f.height === 1080 && f.unit === 'W/(m^2*sr)')
    assert.deepEqual(f.channels, ['direct', 'indirect', 'specular', 'total'])
    assert.deepEqual(f.linearTolerance, {
      absolute: 0.001,
      relative: 0.002,
      rule: 'max',
      allChannelsWithinTolerance: true,
    })
    assert(
      f.sampled.spp === 256 &&
        f.sampled.pixels === 14400 &&
        !f.sampled.noiseUnresolved &&
        !f.sampled.deviceSeedDisagreement,
    )
    assert.deepEqual(
      f.sampled.runs.map((x: { seed: number }) => x.seed),
      [1306, 1879],
    )
    const devices = apis.map((api) => {
      const seq = diagnostics.find((x) => x.api === api)
      assert(
        seq.giMax < 1e-6 &&
          seq.longest === 0 &&
          seq.black === 0 &&
          seq.relit > 0 &&
          seq.stationarySquaredDeviation === 0,
      )
      assert.deepEqual(seq.over, [0, 0, 0, 0])
      const cap = f.captures[api]
      assert.equal(cap.frameBytes, 1920 * 1080 * 4 * 4)
      assert.equal(cap.inputSha256, reference.captures[api].inputSha256)
      inputs.add(cap.inputSha256 + '/' + f.reference.sha256)
      for (const key of f.channels) {
        assert.equal(f.full[api].frame[key].overTolerance, 0)
        assert.equal(f.full.webgl2AgainstWebgpu.frame[key].overTolerance, 0)
      }
      const areas = ['wall', 'reflection', 'shadow', 'edge'].map((name) => {
        const held = f.full[api].masks[name]
        assert.equal(held.pixels, reference.full[api].masks[name].pixels)
        assert(held.total.relativeL1 !== null && held.total.relativeL1 <= 0.05)
        return held.total.relativeL1 as number
      })
      const centre = f.full[api].masks.reflection.specular.centroidPixels
      assert(centre !== null && centre <= 1)
      return {
        api,
        frame: cap.frameSha256,
        sameBits: cap.frameSha256 === reference.captures[api].frameSha256,
        regionMax: Math.max(...areas),
        centre,
        full: f.full[api].frame.total,
        temporal: seq,
      }
    })
    return { trial, cpu, gpu, devices, between: f.full.webgl2AgainstWebgpu.frame.total }
  })
assert.equal(inputs.size, 1)
for (const k of ['cpu', 'gpu'] as const) {
  assert.equal(new Set(data.map((x) => x[k].hash)).size, 3)
  assert.equal(new Set(data.map((x) => x[k].count)).size, 1)
}
records.save(out)
console.log(JSON.stringify({ input: [...inputs][0], data }, null, 2))
