/** Compare two captures of the same 1920×1080 exposure. Raw files are linear
 * float32 little-endian, top row first, before display or tone mapping. */
import { deepStrictEqual } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { analytic, compare, reference, regions, type FilmInput } from './radiance-film'

const directory = process.argv[2]
if (!directory || process.argv.length !== 3) throw Error('Expected one capture directory')
const width = 1920,
  height = 1080,
  channels = ['direct', 'indirect', 'specular', 'total'] as const
const size = width * height * channels.length
const sha = (data: ArrayBufferView) =>
  createHash('sha256')
    .update(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
    .digest('hex')
const seeds = [1306, 1879] as const,
  spp = 256
// Pixel centres at (12i + 6.5, 12j + 6.5) in the original target.
const ids = Array.from(
  { length: 160 * 90 },
  (_, i) => (12 * Math.floor(i / 160) + 6) * width + 12 * (i % 160) + 6,
)

async function capture(api: 'webgpu' | 'webgl2') {
  const json = await readFile(join(directory, api + '.json'))
  const input: FilmInput = JSON.parse(json.toString('utf8'))
  const bytes = await readFile(join(directory, api + '.f32'))
  if (bytes.byteLength !== size * 4) throw RangeError('Expected full FHD RGBA32F for ' + api)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const linear = new Float32Array(size)
  for (let i = 0; i < size; i++) {
    const value = view.getFloat32(i * 4, true)
    if (!Number.isFinite(value) || value < 0)
      throw RangeError('Invalid ' + api + ' radiance at component ' + i)
    linear[i] = value
  }
  return {
    input,
    linear,
    identity: { inputSha256: sha(json), frameSha256: sha(bytes), frameBytes: bytes.byteLength },
  }
}

const gpu = await capture('webgpu'),
  gl = await capture('webgl2')
deepStrictEqual(gpu.input, gl.input, 'Mismatched scene, exposure or GI inputs')
const input = gpu.input
// Evaluate the complete closed form once, including the samples used below.
const exact = analytic(input, width, height)
const subset = new Float64Array(4 * ids.length)
for (const [i, id] of ids.entries()) subset.set(exact.subarray(id * 4, id * 4 + 4), 4 * i)

type Linear = Float32Array | Float64Array
type Comparison = ReturnType<typeof compare>
function exceeded(row: Comparison) {
  return channels.filter((c) => row[c].overTolerance > 0)
}
function inspect(expected: Float64Array, actual: Linear) {
  const frame = compare(expected, actual, width, height)
  const masks = regions(input, expected, actual, width, height)
  const failed = exceeded(frame)
  const worst = failed.map((channel) => {
    const c = channels.indexOf(channel)
    let peak = -1,
      at = -1
    for (let i = c; i < actual.length; i += 4) {
      const error = Math.abs(actual[i] - expected[i])
      if (error > Math.max(0.001, 0.002 * expected[i]) && error > peak) {
        peak = error
        at = i
      }
    }
    if (at < 0) throw Error('Missing violating pixel')
    const id = (at - c) / 4
    return {
      channel,
      x: id % width,
      y: Math.floor(id / width),
      reference: expected[at],
      observed: actual[at],
    }
  })
  return { failed, worst, frame, masks }
}

const full = {
  webgpu: inspect(exact, gpu.linear),
  webgl2: inspect(exact, gl.linear),
  webgl2AgainstWebgpu: inspect(Float64Array.from(gpu.linear), gl.linear),
}
const a = await reference(input, width, height, seeds[0], spp, ids)
const b = await reference(input, width, height, seeds[1], spp, ids)
const sample = (expected: Float64Array, actual: Linear) => compare(expected, actual, width, height, ids)
const between = sample(a, b)
const runs = [a, b].map((film, i) => ({
  seed: seeds[i],
  sha256: sha(film),
  againstClosedForm: sample(subset, film),
  webgpuAgainstSeed: sample(film, gpu.linear),
  webgl2AgainstSeed: sample(film, gl.linear),
}))
const noiseUnresolved = [between, ...runs.map((r) => r.againstClosedForm)].some(
  (row) => exceeded(row).length > 0,
)
const deviceSeedDisagreement = runs.some(
  (r) => exceeded(r.webgpuAgainstSeed).length > 0 || exceeded(r.webgl2AgainstSeed).length > 0,
)
const passed = Object.values(full).every((row) => !row.failed.length)
console.log(
  JSON.stringify(
    {
      width,
      height,
      channels,
      unit: 'W/(m^2*sr)',
      input,
      captures: { webgpu: gpu.identity, webgl2: gl.identity },
      reference: { method: 'rectangle-boundary-integral', sha256: sha(exact) },
      linearTolerance: {
        absolute: 0.001,
        relative: 0.002,
        rule: 'max',
        allChannelsWithinTolerance: passed,
      },
      full,
      sampled: {
        spp,
        grid: [160, 90],
        nativeStep: 12,
        nativeOffset: [6, 6],
        pixels: ids.length,
        noiseUnresolved,
        deviceSeedDisagreement,
        runs,
        between,
        betweenMasks: regions(input, a, b, width, height, ids),
      },
    },
    null,
    2,
  ),
)
// Keep a complete discrepancy report even on a failing run.
if (!passed || noiseUnresolved || deviceSeedDisagreement) process.exitCode = 1
