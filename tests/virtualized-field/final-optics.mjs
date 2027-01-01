// 05 acceptance cross-check. The reference and the archive readers import no engine code.
//   node tests/virtualized-field/final-optics.mjs <run-directory> [...]
//   node --import tsx tests/virtualized-field/final-optics.mjs --capture <new-archive.json>
//   node tests/virtualized-field/final-optics.mjs --planes <archive.json>
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync, gunzipSync } from 'node:zlib'
import { PNG } from 'pngjs'

const raw = (file) => JSON.parse(readFileSync(file, 'utf8'))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const caseFile = 'docs/features/virtualized-field/acceptance.cases.json'
const { profile, cloud, scale } = raw(caseFile)
const [w, h] = profile.viewport
const side = Math.cbrt(profile.activeTiles) * profile.cellsPerTileSide
const n = w * h
const inputs = ['fixed', 'asymmetric', 'shadow0', 'shadow1']
const apis = ['webgpu', 'webgl2']
const styles = ['linear', 'agx']
assert.deepEqual([w, h, side, scale.representatives], [1280, 720, 32, 10000])
const hit = (cloud.bottomM * cloud.sunDirection[0]) / cloud.sunDirection[1]
const shift = (cloud.accelerationMPerS2 * cloud.durationS ** 2) / 2
assert.ok(Math.abs(hit - cloud.expectedHitXM) < 1e-12)
assert.equal(shift, cloud.expectedOffsetM)
const edges = [0, shift].map((move) => {
  const center = cloud.expectedHitXM + 14 + move - hit
  return [-1, 1].map((s) => ((center + (s * cloud.maskWidthM) / 2) * w) / side)
})
// The initial X row comprises four permutations of 1..8 at one percent
// density. At a face exactly under the pixel centre, choose higher world Y.
const tau = (side * (1 + 8)) / 2 / 100
const columns = new Map()
function expected(input) {
  if (columns.has(input)) return columns.get(input)
  const out = new Float64Array(n)
  const mask = input.startsWith('shadow') ? edges[Number(input.at(-1))] : undefined
  for (let row = 0; row < h; row++) {
    const y = Math.floor(((2 * h - 2 * row - 1) * side) / (2 * h))
    for (let col = 0; col < w; col++) {
      const z = Math.floor(((2 * col + 1) * side) / (2 * w))
      const depth = input === 'asymmetric' ? (tau * (1 + y + 2 * z)) / (3 * side) : tau
      out[row * w + col] = Math.exp(
        -depth - (mask && col >= mask[0] && col < mask[1] ? cloud.sunPathDepth : 0),
      )
    }
  }
  columns.set(input, out)
  return out
}

function density(input) {
  const data = new Float64Array(side ** 3)
  for (let z = 0; z < side; z++)
    for (let y = 0; y < side; y++)
      for (let x = 0; x < side; x++) {
        const factor = input === 'asymmetric' ? (1 + y + 2 * z) / (3 * side) : 1
        data[x + side * (y + side * z)] = ((1 + ((x + 3 * y + 5 * z) % 8)) / 100) * factor
      }
  return data
}
function tolerance(maximum, mean, extra = 0) {
  assert.ok(
    mean >= 0 && mean <= maximum + 1e-12 && maximum <= 0.005 + extra && mean <= 0.001 + extra,
    'optical error ' + JSON.stringify({ maximum, mean, extra }),
  )
}
function finiteError(record) {
  assert.ok(Number.isFinite(record.maximum) && Number.isFinite(record.mean))
  tolerance(record.maximum, record.mean)
}
function checkAdapter(api, adapter) {
  assert.match(adapter, api === 'webgpu' ? /apple/i : /apple m1 max/i)
  assert.doesNotMatch(adapter, /software|swiftshader|mock|recording|llvmpipe|fallback|cpu|lavapipe/i)
}

// On this achromatic fixture, ideal neutral RGB is invariant to the gamut
// matrices. Allow one code value for the rounded matrix entries and half floats.
function neutral(light, curve) {
  let v = light
  if (curve === 'agx') {
    const t = (Math.log2(light) + 12.47393) / 16.499999
    const u =
      15.5 * t ** 6 -
      40.14 * t ** 5 +
      31.96 * t ** 4 -
      6.868 * t ** 3 +
      0.4298 * t ** 2 +
      0.1191 * t -
      0.00232
    v = Math.max(0, u) ** 2.2
  }
  return Math.round(255 * (1.055 * v ** (1 / 2.4) - 0.055))
}
const displays = new Map()
function display(input, curve) {
  const key = input + curve
  if (!displays.has(key)) {
    const values = new Map()
    displays.set(
      key,
      Uint8Array.from(expected(input), (x) => {
        if (!values.has(x)) values.set(x, neutral(x, curve))
        return values.get(x)
      }),
    )
  }
  return displays.get(key)
}
function opticsPng(bytes, input, style) {
  const reference = style ? display(input, style) : expected(input)
  let max = 0,
    sum = 0
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      const value = bytes[i * 4 + c]
      const e = Math.abs((style ? value : value / 255) - reference[i])
      max = Math.max(max, e)
      sum += e
    }
    if (bytes[4 * i + 3] !== 255) throw Error('Nonopaque output')
  }
  if (style) assert.ok(max <= 1, input + ' ' + style + ' max display delta ' + max)
  else tolerance(max, sum / (3 * n), 0.5 / 255)
  return max
}
function coverage(bytes, visible) {
  const ids = new Uint8Array(visible + 1)
  let pixels = 0
  for (let i = 0; i < bytes.length; i += 4) {
    const id = bytes[i] + bytes[i + 1] * 256 + bytes[i + 2] * 65536
    if (id > visible || bytes[i + 3] !== 255) throw Error('Invalid owner token')
    if (id) {
      pixels++
      ids[id] = 1
    }
  }
  const distinct = ids.reduce((x, y) => x + y, 0)
  assert.equal(distinct, visible)
  return { pixels, distinct }
}

function inspectRun(dir) {
  let checked = 0,
    pngMax = 0,
    maxDisplayCodes = 0,
    recoveredPairs = 0
  const report = (name) => {
    const trace = raw(join(dir, name + '.log'))
    const saved = raw(join(trace.root, 'report.json'))
    const root = trace.root
    if (name === 'offline') assert.deepEqual(saved, trace)
    else {
      const { root: _, ...recorded } = trace
      assert.deepEqual(saved, recorded)
      assert.equal(saved.host.action, 'quality')
      assert.equal(saved.host.api, name.split('-')[0])
    }
    const seen = new Set()
    function image(key) {
      assert.ok(!seen.has(key))
      seen.add(key)
      const buf = readFileSync(join(root, key + '.png'))
      const picture = PNG.sync.read(buf)
      assert.deepEqual([picture.width, picture.height], [w, h])
      checked++
      return picture.data
    }
    function finish() {
      assert.deepEqual(
        [...seen].map((x) => x + '.png').sort(),
        readdirSync(root)
          .filter((x) => x.endsWith('.png'))
          .sort(),
      )
    }
    return { saved, image, finish }
  }
  const offline = report('offline')
  assert.equal(offline.saved.runs.length, 2)
  for (const [i, r] of offline.saved.runs.entries()) {
    assert.deepEqual([r.width, r.height, r.asymmetry], [w, h, Boolean(i)])
    finiteError(r.error)
    finiteError(r.transmission)
    for (const style of styles) {
      const input = inputs[i]
      maxDisplayCodes = Math.max(
        maxDisplayCodes,
        opticsPng(offline.image(input + '-' + style), input, style),
      )
    }
  }
  offline.finish()
  const devices = {}
  const hashes = inputs.slice(0, 2).map((x) => sha(density(x)))
  for (const api of apis) {
    const { saved, image, finish } = report(api + '-quality')
    checkAdapter(api, saved.adapter)
    assert.deepEqual(saved.unchangedSources, hashes)
    assert.equal(saved.diagnostics.length, 8)
    assert.equal(saved.shadows.length, 6)
    const ownerPixels = []
    for (const input of inputs.slice(0, 2)) {
      const optical = new Map()
      for (const [index, visible] of [scale.representatives, scale.representatives / 2].entries()) {
        const rows = saved.diagnostics.filter((r) => r.input === input && r.visible === visible)
        assert.deepEqual(
          rows.map((r) => r.stage),
          ['before', 'restored'],
        )
        for (const r of rows) {
          finiteError(r.transmission)
          finiteError(r.direct)
          assert.equal(r.revision, inputs.indexOf(input))
          assert.ok(r.residual >= 0 && r.residual <= 0.005)
          const front = expected(input)[0]
          assert.ok(Math.abs(front - r.firstPixel.reference) <= 1e-6)
          assert.ok(Math.abs(front - r.firstPixel.raw[0]) <= 0.005)
          assert.equal(r.firstPixel.direct.length, 3)
          for (const lane of r.firstPixel.direct) assert.ok(Math.abs(lane - front) <= 0.005)
        }
        for (const label of ['transmission', 'direct', 'samples', ...styles]) {
          const before = image(input + '-before' + index + '-' + label)
          const after = image(input + '-restored' + index + '-' + label)
          assert.ok(before.equals(after), 'Recovery mismatch: ' + input + ' ' + label)
          recoveredPairs++
          if (label === 'samples') {
            const c = coverage(before, visible)
            for (const row of rows) assert.deepEqual(c, row.coverage)
            ownerPixels.push(c.pixels)
          } else {
            if (index === 0) optical.set(label, sha(before))
            else assert.equal(sha(before), optical.get(label), 'Optical output changed with point count')
            if (styles.includes(label))
              maxDisplayCodes = Math.max(maxDisplayCodes, opticsPng(before, input, label))
            else pngMax = Math.max(pngMax, opticsPng(before, input))
          }
        }
      }
    }
    assert.equal(saved.interventions.length, 2)
    for (const [i, r] of saved.interventions.entries()) {
      assert.equal(r.stage, ['before', 'restored'][i])
      assert.ok(r.originalLimit > r.injectedLimit)
      assert.equal(r.injectedLimit, 4096)
      assert.equal(r.accepted, 2)
      assert.deepEqual(
        r.attempts,
        ['render.sampleCapacity', 'render.authority'].map((reason) => ({
          reason,
          writes: 0,
          presents: 0,
        })),
      )
      finiteError(r.restored)
    }
    for (const [i, [start, end]] of edges.entries()) {
      const group = saved.shadows.filter((r) => r.atUs === i * cloud.durationS * 1e6)
      assert.deepEqual(
        group.map((r) => [r.label, r.x]),
        [
          ['near', -1],
          ['far', -33],
          ['return', -1],
        ],
      )
      assert.equal(new Set(group.map((r) => r.revision)).size, 1)
      for (const r of group) {
        assert.deepEqual([r.start, r.end], [start, end])
        assert.ok(r.temporal >= 0 && r.temporal <= 0.005)
        finiteError(r.transmission)
        finiteError(r.direct)
      }
      for (const style of styles) {
        let first
        for (const r of group) {
          const bytes = image('shadow-' + i + '-' + r.label + '-' + style)
          if (first) assert.ok(first.equals(bytes), 'Temporal change during camera switch')
          else first = bytes
        }
        maxDisplayCodes = Math.max(maxDisplayCodes, opticsPng(first, 'shadow' + i, style))
      }
    }
    finish()
    devices[api] = { adapter: saved.adapter, ownerPixels }
  }
  assert.equal(checked, 108)
  return { dir, checked, recoveredPairs, pngMax, maxDisplayCodes, edges, devices }
}

// A separate, untimed capture using the acceptance scene, camera, sample sets
// and actual device entry points. None of the prior comparison helpers run.
// Save linear scalar R and RGB as compressed native little-endian floats.
const harness = `
globalThis.capture05 = async function (api, fields) {
  async function encode(picture, lanes) {
    const { data, channels } = picture
    if (picture.width !== width || picture.height !== height || channels < lanes ||
        data.length !== width * height * channels) throw Error('Invalid attachment layout')
    const flat = new Float32Array(width * height * lanes)
    for(let i = 0; i < width * height; i++)
      for(let c = 0; c < lanes; c++) flat[i * lanes + c] = data[i * channels + c]
    const stream = new Blob([flat.buffer]).stream().pipeThrough(new CompressionStream('gzip'))
    const gz = new Uint8Array(await new Response(stream).arrayBuffer())
    let result = ''
    for(let i = 0; i < gz.length; i += 4096) result += String.fromCharCode(...gz.subarray(i,i+4096))
    return btoa(result)
  }
  const device = await open(api)
  let session
  try {
    const adapter = identity(device), frames = []
    session = await scene(device, true)
    let tick = 0
    for (const [i, entry] of fields.entries()) {
      const source = new Float64Array(Uint8Array.from(atob(entry.base64), c=>c.charCodeAt(0)).buffer)
      const frame = project(source, i, 1)
      try {
        const distances = i < 2 ? [-1, -1] : [-1,-33,-1]
        for(const [j,x] of distances.entries()){
          if(i>=2)await session.view.update({camera:{...camera, position:[x,16,16], far:80}, jitter:false})
          const samples = j===1 ? partial : full
          const stats = await session.draw(frame, ++tick, samples)
          const transmission = await encode(await session.view.capture('sampled.transmission'),1)
          const direct = await encode(await session.view.capture('scene.color'),3)
          frames.push({input:entry.input,x,visible:stats.metrics['render.sampled.points'],revision:frame.medium.version.revision,transmission,direct})
        }
      } finally {frame.release()}
    }
    return {adapter,frames}
  } finally {session?.close();device.dispose()}
}
`

async function cpuCapture() {
  const field = await import('everlight-engine/field')
  const observation = await import('everlight-engine/observation')
  const representation = await import('@everlight/rendering/representation')
  const offline = await import('@everlight/rendering/offline')
  const take = (r) => {
    assert.ok(r.ok, r.error?.code)
    return r.value
  }
  const cloudPlacement = {
    centerM: cloud.expectedHitXM + 14,
    widthM: cloud.maskWidthM,
    bottomM: cloud.bottomM,
    depth: cloud.sunPathDepth,
  }
  const still = { atUs: 0, offsetM: 0, windMps: 0 }
  const moved = take(
    field.cloudOffset(still, {
      fromUs: 0,
      toUs: cloud.durationS * 1e6,
      endMps: cloud.durationS * cloud.accelerationMPerS2,
    }),
  )
  assert.equal(moved.offsetM, shift)
  const fields = [],
    frames = []
  const bind = representation.prepareMedium('dust', 'visible')
  for (const [at, input] of inputs.entries()) {
    const data = density(input)
    if (at >= 2)
      for (let z = 0; z < side; z++) {
        const sun = take(
          field.cloudRay(cloudPlacement, at === 2 ? still : moved, [z + 0.5, 0, 0], cloud.sunDirection),
        )
        const extra = -Math.log(sun.transmittance) / side
        for (let i = z * side ** 2; i < (z + 1) * side ** 2; i++) data[i] += extra
      }
    fields.push({ input, base64: Buffer.from(data.buffer).toString('base64'), digest: sha(data) })
    const grant = observation.authorize({
      id: 'lens',
      scope: 'field',
      generation: 1,
      fields: ['dust'],
      span: [0, at + 1],
    })
    const read = take(
      observation.pin(
        {
          source: 'live',
          scope: 'field',
          generation: 1,
          at,
          revision: at,
          committedThrough: at,
          values: {
            dust: {
              origin: [0, 0, 0],
              size: [side, side, side],
              cellM: 1,
              band: 'visible',
              unit: 'kg/m^3',
              coefficient: 1,
              values: Array.from(data),
            },
          },
        },
        grant,
      ),
    )
    const medium = bind(read)
    try {
      const measured = offline.transmit(
        { width: w, height: h, radiance: new Float64Array(3 * n).fill(1) },
        medium,
      )
      const pack = (a) => gzipSync(a).toString('base64')
      frames.push({ input, transmission: pack(measured.transmission), direct: pack(measured.radiance) })
    } finally {
      medium.release()
      read.release()
      grant.revoke()
    }
  }
  return { fields, frames }
}

async function capture(file) {
  const { tsImport } = await import('tsx/esm/api')
  const { withGpuPage } = await tsImport('../../packages/rendering/tools/gpu-page.ts', import.meta.url)
  const { within } = await tsImport('../../packages/rendering/tools/gpu-guard.ts', import.meta.url)
  const actual = await cpuCapture()
  const dir = dirname(fileURLToPath(import.meta.url))
  const entry = readFileSync(join(dir, 'browser.entry.mjs'), 'utf8')
  const result = {
    at: new Date().toISOString(),
    viewport: [w, h],
    side,
    inputs: actual.fields.map(({ input, digest }) => ({ input, digest })),
    fixture: sha(readFileSync(caseFile)),
    entry: sha(entry),
    offline: actual.frames,
    devices: {},
  }
  for (const api of apis) {
    await withGpuPage(
      { contents: entry + '\n' + harness, resolveDir: dir },
      async (page, { browser }) => {
        const device = await within('linear capture ' + api, 120000, () =>
          page.evaluate(([api, fields]) => globalThis.capture05(api, fields), [api, actual.fields]),
        )
        result.devices[api] = { ...device, chrome: browser.version() }
      },
      { tsconfig: 'tsconfig.json', gpu: 'metal', viewport: { width: w, height: h } },
    )
  }
  writeFileSync(file, JSON.stringify(result) + '\n', { flag: 'wx' })
}

function decode(frame, key, ArrayType) {
  const size = n * (key === 'direct' ? 3 : 1) * ArrayType.BYTES_PER_ELEMENT
  const bytes = gunzipSync(Buffer.from(frame[key], 'base64'), { maxOutputLength: size })
  assert.equal(bytes.length, size)
  return new ArrayType(bytes.buffer, bytes.byteOffset, bytes.length / ArrayType.BYTES_PER_ELEMENT)
}
function errors(values, reference, step) {
  assert.equal(reference.length * step, values.length)
  let maximum = 0,
    total = 0
  for (let i = 0; i < reference.length; i++)
    for (let c = 0; c < step; c++) {
      const e = Math.abs(values[i * step + c] - reference[i])
      if (!Number.isFinite(e)) throw Error('Nonfinite linear output')
      total += e
      maximum = Math.max(maximum, e)
    }
  const mean = total / values.length
  tolerance(maximum, mean)
  return { maximum, mean }
}
function inspectPlanes(file) {
  const { viewport, side: width, fixture, entry, offline, devices, inputs: source } = raw(file)
  assert.deepEqual(viewport, [w, h])
  assert.equal(width, side)
  assert.equal(fixture, sha(readFileSync(caseFile)))
  assert.equal(entry, sha(readFileSync(new URL('./browser.entry.mjs', import.meta.url))))
  assert.deepEqual(
    source.slice(0, 2),
    inputs.slice(0, 2).map((input) => ({ input, digest: sha(density(input)) })),
  )
  assert.deepEqual(
    offline.map((f) => f.input),
    inputs,
  )
  const results = { offline: [], devices: {} }
  for (const frame of offline) {
    const ref = expected(frame.input)
    const row = { input: frame.input }
    for (const key of ['transmission', 'direct']) {
      row[key] = errors(decode(frame, key, Float64Array), ref, key === 'direct' ? 3 : 1)
    }
    results.offline.push(row)
  }
  for (const api of apis) {
    const { frames, adapter, chrome } = devices[api]
    checkAdapter(api, adapter)
    assert.equal(chrome, devices.webgpu.chrome)
    assert.equal(frames.length, 10)
    const summary = { adapter, chrome, frames: frames.length, maxTransition: 0, byInput: [] }
    const byInput = summary.byInput
    for (const [i, input] of inputs.entries()) {
      const same = frames.filter((f) => f.input === input)
      const expectedViews =
        i < 2
          ? [
              [-1, 10000],
              [-1, 5000],
            ]
          : [
              [-1, 10000],
              [-33, 5000],
              [-1, 10000],
            ]
      assert.deepEqual(
        same.map((f) => [f.x, f.visible]),
        expectedViews,
      )
      assert.ok(same.every((f) => f.revision === i))
      const stats = { input }
      for (const key of ['transmission', 'direct']) {
        const ref = expected(input)
        const renderer = decode(offline[i], key, Float64Array)
        let first,
          maximum = 0,
          mean = 0,
          offlineMax = 0,
          offlineMean = 0
        for (const frame of same) {
          const values = decode(frame, key, Float32Array)
          const analytic = errors(values, ref, key === 'direct' ? 3 : 1)
          const rendered = errors(values, renderer, 1)
          maximum = Math.max(maximum, analytic.maximum)
          mean = Math.max(mean, analytic.mean)
          offlineMax = Math.max(offlineMax, rendered.maximum)
          offlineMean = Math.max(offlineMean, rendered.mean)
          if (first)
            for (let i = 0; i < values.length; i++)
              summary.maxTransition = Math.max(summary.maxTransition, Math.abs(values[i] - first[i]))
          else first = values
        }
        stats[key] = { maximum, mean, offlineMax, offlineMean }
      }
      byInput.push(stats)
    }
    assert.ok(summary.maxTransition <= 0.005)
    results.devices[api] = summary
  }
  return results
}

const [action, ...args] = process.argv.slice(2)
if (action === '--capture' || action === '--planes') {
  assert.equal(args.length, 1)
  if (action === '--capture') await capture(args[0])
  console.log(JSON.stringify(inspectPlanes(args[0])))
} else if (action === '--offline') {
  const { frames } = await cpuCapture()
  for (const f of frames)
    for (const key of ['transmission', 'direct']) {
      const values = decode(f, key, Float64Array)
      console.log(f.input, key, errors(values, expected(f.input), key === 'direct' ? 3 : 1))
    }
} else {
  assert.ok(action, 'Supply a run directory or --capture / --planes and file')
  for (const dir of [action, ...args]) console.log(JSON.stringify(inspectRun(dir)))
}
