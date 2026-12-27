// Offline 05 audit. No renderer, browser, or measurement helpers are loaded.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { gunzip, gunzipSync } from 'node:zlib'

const root = 'artifacts/graphics-v1-04'
const archive = 'docs/features/graphics/v1/measurements'
const inflate = promisify(gunzip)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const regions = ['absolute', 'still', 'travel', 'plane', 'edges', 'reveals']

export async function readFrame(path, bytes, digest) {
  const rgb = await inflate(await readFile(path), { maxOutputLength: bytes })
  assert.equal(rgb.length, bytes, path + ' dimensions')
  assert.equal(sha(rgb), digest, path + ' SHA-256')
  return rgb
}

function location(width, seq, i) {
  const pixel = Math.trunc(i / 3)
  return { seq, x: pixel % width, y: Math.trunc(pixel / width), channel: 'rgb'[i % 3] }
}

function record(tally, delta, width, seq, index) {
  tally.bins[delta]++
  if (delta > tally.max) {
    tally.max = delta
    tally.worst = location(width, seq, index)
  }
}

function reduce({ bins, max, worst }) {
  const n = bins.reduce((a, b) => a + b)
  assert.ok(n > 0, 'No RGB samples')
  const sum = bins.reduce((a, count, value) => a + count * value, 0)
  let tail = 0
  let p99 = max
  // Walk from the upper tail. Exactly 1% higher values are allowed.
  while ((tail + bins[p99]) * 100 <= n) tail += bins[p99--]
  return { n, mean: sum / n, p99, max, worst }
}

export function comparison(width, height) {
  const size = width * height * 3
  const stats = Object.fromEntries(
    regions.map((key) => [key, { bins: new Float64Array(511), max: 0, worst: null }]),
  )
  const { absolute, travel, still } = stats
  let first = null
  let same = 0
  let next = 60
  let previous
  function sample({ seq, edges, reveals, still: plane }, before, after) {
    assert.equal(seq, next++, 'RGB sequence')
    assert.equal(before.length, size)
    assert.equal(after.length, size)
    const equal = before.equals(after)
    if (equal) same++
    const moving = seq >= 120 && seq < 240
    if (equal && (!moving || previous.equal)) {
      absolute.bins[0] += size
      const group = moving ? travel : still
      group.bins[0] += size
    } else {
      const oldBefore = previous?.before
      const oldAfter = previous?.after
      for (let i = 0; i < size; i++) {
        const error = Math.abs(before[i] - after[i])
        if (error && !first) first = { ...location(width, seq, i), before: before[i], after: after[i] }
        record(absolute, error, width, seq, i)
        if (moving) {
          // Difference of two independent temporal derivatives, including 119 -> 120.
          const left = before[i] - oldBefore[i]
          const right = after[i] - oldAfter[i]
          record(travel, Math.abs(left - right), width, seq, i)
        } else record(still, error, width, seq, i)
      }
    }
    for (const [key, points] of [
      ['plane', plane],
      ['edges', edges],
      ['reveals', reveals],
    ]) {
      for (const point of points) {
        const index = (key === 'plane' ? point : point[0]) * 3
        assert.ok(Number.isInteger(index) && index >= 0 && index < size, 'Mask bounds')
        for (let i = index; i < index + 3; i++)
          record(stats[key], Math.abs(before[i] - after[i]), width, seq, i)
      }
    }
    previous = { before, after, equal }
  }
  function finish() {
    assert.equal(next, 300, 'Missing RGB frames')
    const result = Object.fromEntries(regions.map((key) => [key, reduce(stats[key])]))
    result.pass =
      ['absolute', 'still', 'travel'].every((key) => result[key].p99 <= 1) &&
      result.still.mean <= 0.25 &&
      result.travel.mean <= 0.25
    return { same, first, result }
  }
  return { sample, finish }
}

function loadCapture(api, height, mode, version, input) {
  const label = [api, height, mode, version].join('-')
  const path = join(
    root,
    api === 'webgl2' ? 'commands' : '',
    version,
    api,
    String(height),
    mode,
    'capture.json',
  )
  const raw = json(path)
  assert.deepEqual(
    [raw.api, raw.height, raw.width, raw.input, raw.data.kind, raw.data.mode, raw.data.version],
    [api, height, (height * 16) / 9, input, 'capture', mode, version],
    label,
  )
  const digests = raw.data.pixels.map(({ seq, digest }, i) => {
    assert.equal(seq, i + 60, label)
    return digest
  })
  assert.equal(digests.length, 240, label)
  assert.equal(readdirSync(path + '.frames').length, 240, label)
  const record = { label, path, id: raw.id, digests, api, mode, version }
  if (height < 720) return record
  const stored = JSON.parse(gunzipSync(readFileSync(join(archive, label + '.json.gz'))))
  assert.deepEqual(stored.capture, raw, label)
  return { ...record, comparison: stored.comparison, cross: stored.cross, prior: stored.prior }
}

function road(height, input) {
  const rows = []
  for (const api of height === 1080 ? ['webgpu'] : ['webgpu', 'webgl2']) {
    for (const mode of ['native', 'spatial', 'taa', 'temporal']) {
      const variants =
        mode === 'taa'
          ? ['surface', 'boundedTaa']
          : mode === 'temporal'
            ? ['surface', 'bounds']
            : mode === 'native' && height === 1080
              ? ['bounds']
              : ['bounds', 'weather']
      for (const version of ['baseline', ...variants])
        rows.push(loadCapture(api, height, mode, version, input))
    }
  }
  const checks = []
  for (const [b, item] of rows.entries()) {
    const { api, mode, version, label, path } = item
    const small = height < 720
    function pair(field, file, required, refApi, refMode, refVersion) {
      if (!required) {
        assert.ok(item[field] == null, label + ' unexpected ' + field)
        return
      }
      const saved = json(path + '.' + file + '.json')
      if (!small) assert.deepEqual(saved, item[field], label + ' ' + field)
      const a = rows.findIndex((c) => c.api === refApi && c.mode === refMode && c.version === refVersion)
      assert.ok(a >= 0 && a !== b, label + ' reference')
      assert.deepEqual(
        [saved.input, saved.reference, saved.comparison, saved.refMode],
        [input, rows[a].id, item.id, refMode],
        label + ' ' + field,
      )
      checks.push({ a, b, field, saved, ...comparison((height * 16) / 9, height) })
    }
    const isBase = version === 'baseline'
    const hasDiff = small
      ? api === 'webgpu' && (version === 'bounds' || (isBase && height === 90 && mode === 'temporal'))
      : !isBase || mode !== 'native'
    pair('comparison', 'diff', hasDiff, api, isBase ? 'native' : mode, 'baseline')
    pair('cross', 'cross', api === 'webgl2' && !small, 'webgpu', mode, version)
    const prior =
      version === 'weather' ? 'bounds' : version === 'boundedTaa' && height === 1080 ? 'surface' : null
    pair('prior', 'prior', prior && !small, api, mode, prior)
  }
  return { rows, checks }
}

export async function auditHeight(height, progress) {
  const manifest = readFileSync(join(archive, 'input.json'))
  assert.deepEqual(readFileSync(join(root, 'input/manifest.json')), manifest)
  const masks = gunzipSync(readFileSync(join(root, 'input', height + '.json.gz')))
  assert.equal(sha(masks), JSON.parse(manifest).files.find((v) => v.height === height).hash)
  const { frames } = JSON.parse(masks)
  assert.equal(frames.length, 240)
  const { rows, checks } = road(height, sha(manifest))
  const size = (height * height * 16) / 3
  const fingerprint = createHash('sha256')
  for (const [index, mask] of frames.entries()) {
    assert.equal(mask.seq, index + 60)
    const bytes = await Promise.all(
      rows.map(({ path, digests }) =>
        readFrame(join(path + '.frames', mask.seq + '.gz'), size, digests[index]),
      ),
    )
    for (const { a, b, sample } of checks) sample(mask, bytes[a], bytes[b])
    for (const { digests } of rows) fingerprint.update(digests[index], 'hex')
    if ((index + 1) % 60 === 0)
      progress?.(height, (index + 1) * rows.length, frames.length * rows.length)
  }
  const totals = { comparison: 0, prior: 0, cross: 0 }
  let channels = 0
  let pass = 0
  for (const { b, field, finish, saved } of checks) {
    const computed = finish()
    const { label, version, api } = rows[b]
    // The first four WebGPU diagnostics predate the first-difference field.
    const legacy = field === 'comparison' && version === 'baseline' && api === 'webgpu' && height <= 720
    const { first, same, result } = saved
    assert.deepEqual(
      { same: computed.same, result: computed.result },
      { same, result },
      label + ' ' + field,
    )
    if (!legacy) assert.deepEqual(computed.first, first, label + ' first')
    else assert.equal(first, undefined)
    totals[field]++
    channels += computed.result.absolute.n
    if (computed.result.pass) pass++
  }
  return {
    height,
    frames: rows.length * 240,
    channels,
    ...totals,
    rgbPass: pass,
    sha256: fingerprint.digest('hex'),
  }
}

// The hardware probes saved RGBA without 04 hashes. Test matching repeat
// exposures byte-for-byte, separately from the hashed RGB road comparisons.
export function auditProbes() {
  const { checks } = JSON.parse(gunzipSync(readFileSync(join(archive, 'probes.json.gz'))))
  const seen = new Map()
  const fingerprint = createHash('sha256')
  let frames = 0
  for (const { api, profile, results } of checks) {
    const dir = join(root, profile === 'default' ? '' : profile, 'gates', api)
    for (const { tag, width, height, id } of results) {
      if (!/^(first|short|(half|base)-[12])$/.test(tag)) continue
      const path = join(dir, tag + '.json')
      const probe = json(path)
      assert.deepEqual([probe.id, probe.api, probe.width, probe.height], [id, api, width, height])
      const round = probe.data.rounds.at(-1)
      const count = tag === 'first' ? 1 : tag === 'short' ? 5 : 31
      assert.deepEqual(
        [round.role, round.sequence.length, readdirSync(path + '.frames').length],
        ['capture', count, count],
        path,
      )
      for (const [index, { seq }] of round.sequence.entries()) {
        assert.equal(seq, index)
        const rgba = gunzipSync(readFileSync(join(path + '.frames', seq + '.gz')))
        assert.equal(rgba.length, width * height * 4)
        const key = [api, width, height, seq].join('-')
        if (seen.has(key)) assert.ok(rgba.equals(seen.get(key)), key + ' repeat RGBA')
        else seen.set(key, rgba)
        fingerprint.update(rgba)
        frames++
      }
    }
  }
  assert.equal(frames, 297)
  return { rgba: frames, repeats: frames - seen.size, sha256: fingerprint.digest('hex') }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.ok(
    existsSync(root),
    'Missing local 04 frames in ' + root + '. RGB verification requires the original captures.',
  )
  const probes = auditProbes()
  const roads = []
  for (const height of [90, 180, 720, 1080])
    roads.push(
      await auditHeight(height, (h, done, total) => console.error(h + 'p RGB', done, '/', total)),
    )
  console.log(JSON.stringify({ probes, roads }, null, 2))
}
