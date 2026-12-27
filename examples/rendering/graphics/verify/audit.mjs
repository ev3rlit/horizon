// Offline only. No rendering or 04 measurement modules are loaded here.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { controls, cost, near, trial } from './clock.mjs'
import { checkRays, surface } from './surface.mjs'
import { inputHash, lightHistory, matchCost, sessions, sha } from './records.mjs'
import { qualify } from './probes.mjs'

const archive = 'docs/features/graphics/v1/measurements/'
const root = 'artifacts/graphics-v1-04/'
const read = (file) => JSON.parse(readFileSync(root + file, 'utf8'))
const packed = (file) => gunzipSync(readFileSync(archive + file + '.json.gz'))
const open = (file) => JSON.parse(packed(file))

// Use the preregistered comparisons, not the set of files that happens to exist.
function treatments(h) {
  return {
    native: h === 1080 ? ['bounds'] : ['bounds', 'weather'],
    spatial: ['bounds', 'weather'],
    taa: ['surface', 'boundedTaa'],
    temporal: ['surface', 'bounds'],
  }
}

export function inventory() {
  const names = []
  for (const [api, h] of [
    ['webgpu', 720],
    ['webgpu', 1080],
    ['webgl2', 720],
  ]) {
    for (const [mode, candidates] of Object.entries(treatments(h))) {
      for (const version of ['baseline', ...candidates]) {
        const key = [api, h, mode, version].join('-')
        names.push(key)
        if ((mode === 'native' && version !== 'baseline') || version === 'boundedTaa')
          names.push(key + '.controls')
      }
    }
  }
  return names.sort()
}

export function checkInventory(actual) {
  assert.deepEqual(
    [...actual].sort(),
    inventory(),
    'missing or unexpected API, treatment or order control',
  )
}

export function gate(before, after, image, pairs) {
  const valid = [before, after].every((n) => Number.isFinite(n) && n > 0)
  const enough = valid ? after <= 0.9 * before : null
  const paired = pairs?.length === 2 ? pairs.every((p) => p.pass === true) : null
  return {
    reduction: valid ? 1 - after / before : null,
    enough,
    image,
    paired,
    pass: enough === true && paired === true && image === true,
  }
}

export function compare(diff, a, b) {
  assert.equal(diff.reference, a.id)
  assert.equal(diff.comparison, b.id)
  assert.equal(diff.input, inputHash)
  const stable = b.deviation <= a.deviation
  const reveal = b.reveal <= a.reveal
  assert.deepEqual([diff.light, diff.stable, diff.reveal], [true, stable, reveal])
  // Full-frame results have a separate byte-level replay in rgb.mjs.
  const { still, travel, absolute } = diff.result
  const rgb =
    still.mean <= 0.25 && travel.mean <= 0.25 && Math.max(still.p99, travel.p99, absolute.p99) <= 1
  assert.equal(diff.result.pass, rgb)
  const image = rgb && stable && reveal
  assert.equal(
    diff.pass,
    diff.version === 'baseline' || (diff.refApi && diff.refApi !== diff.api) ? null : image,
  )
  return image
}

export function audit(raw) {
  const input = readFileSync(archive + 'input.json')
  assert.equal(sha(input), inputHash)
  if (raw) assert(input.equals(readFileSync(root + 'input/manifest.json')))
  const manifest = JSON.parse(input)
  for (const [file, hash] of manifest.source)
    assert.equal(sha(readFileSync('examples/rendering/graphics/' + file + '.ts')), hash, file)
  const files = readdirSync(archive)
    .filter((f) => /^web.*\.json\.gz$/.test(f))
    .map((f) => f.slice(0, -8))
  checkInventory(files)
  const probes = open('probes')
  const clocks = qualify(probes, inputHash, raw ? read : undefined)
  if (raw) {
    const errors = readFileSync(root + 'errors.jsonl', 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      // Later recovery profiles have separate prerequisites and their own failure records.
      .filter((v) => !v.args.some((arg) => ['--review', '--fences', '--staged'].includes(arg)))
    assert.deepEqual(
      errors
        .filter((e) => e.args[0] === 'gates')
        .map(({ at, args, error }) => ({ at, args, error: error.split('\n')[0] })),
      probes.errors,
    )
    assert.equal(errors.filter((e) => /Other renderers active|GPU occupied/.test(e.error)).length, 6)
  }
  const masks = new Map()
  for (const spec of manifest.files) {
    const h = spec.height
    if (!raw && h < 720) continue
    const bytes = raw ? gunzipSync(readFileSync(root + 'input/' + h + '.json.gz')) : packed('masks/' + h)
    assert.equal(sha(bytes), spec.hash)
    if (raw && h >= 720) assert(bytes.equals(packed('masks/' + h)))
    const mask = JSON.parse(bytes)
    checkRays(manifest, spec, mask)
    masks.set(h, mask)
  }
  const published = readFileSync(archive + 'report-data.js', 'utf8')
    .split('\n')
    .filter((line) => line.trim().startsWith('{'))
    .flatMap((line) => JSON.parse(line.trim().replace(/,$/, '')).samples)
  assert.equal(published.length, 23)
  const summary = {},
    rows = {}
  const check = sessions()
  let history
  for (const [api, h] of [
    ['webgpu', 720],
    ['webgpu', 1080],
    ['webgl2', 720],
  ]) {
    const driver = api === 'webgpu' ? 'default' : 'commands'
    const { qualified } = clocks[api + '-' + driver]
    const spec = manifest.files.find((f) => f.height === h)
    let reference
    for (const setting of spec.settings) {
      const mode = setting.mode
      const group = [api, h, mode].join('-')
      const base = group + '-baseline'
      for (const version of ['baseline', ...treatments(h)[mode]]) {
        const key = group + '-' + version
        const item = open(key)
        const { capture, runs, labels, comparison, cross, prior } = item
        const path = (driver === 'commands' ? 'commands/' : '') + [version, api, h, mode].join('/') + '/'
        assert.deepEqual(
          [item.api, item.height, item.mode, item.version, item.input, item.qualified],
          [api, h, mode, version, inputHash, qualified],
        )
        check(capture, item, 'capture')
        assert.equal(capture.data.kind, 'capture')
        assert.equal(capture.data.pass, true)
        assert.deepEqual(capture.data.start.inner, setting.inner)
        if (raw) assert.deepEqual(read(path + 'capture.json'), capture)
        const { pixels, start } = capture.data
        if (mode === 'native' && version === 'baseline') reference = pixels
        const quality = surface(capture.data, reference, masks.get(h))
        assert.equal(runs.length, qualified || version === 'baseline' ? 5 : 0)
        assert.equal(labels.length > 0, api === 'webgpu')
        assert.equal(new Set(labels).size, labels.length)
        const trials = runs.map((run, i) => {
          const name = 'cost' + (i + 1)
          check(run, item, name)
          if (raw) matchCost(read(path + name + '.json'), run, labels)
          assert.equal(run.data.kind, 'cost')
          assert.equal(run.data.start.hash, start.hash)
          assert.deepEqual(run.data.start.inner, setting.inner)
          const current = lightHistory(run.data, history?.digest)
          history ??= current
          return trial(run.data, labels, setting.temporal)
        })
        assert.equal(capture.data.light, history.digest)
        assert.deepEqual(capture.data.rates, history.rates)
        assert.deepEqual(
          pixels.map((r) => [r.seq, r.cycles, r.light, r.cascades]),
          history.timeline,
        )
        const timing = cost(trials, item.summary, qualified)
        const row = (rows[key] = { id: capture.id, hash: start.hash, ...quality, timing })
        const source = rows[base]
        let orders = null
        if (files.includes(key + '.controls')) {
          const record = open(key + '.controls')
          assert.deepEqual(
            [record.api, record.height, record.mode, record.version, record.input, record.qualified],
            [api, h, mode, version, inputHash, qualified],
          )
          for (const visit of record.visits) {
            const a = visit.data.name.endsWith('-A')
            check(visit, { api, height: h, mode, version: a ? 'baseline' : version }, visit.data.name)
            assert.equal(visit.data.capture, (a ? source : row).id)
            assert.equal(visit.data.hash, (a ? source : row).hash)
            if (raw) {
              const { environment, ...original } = read(path + visit.data.name + '.json')
              assert.deepEqual(original, visit)
            }
          }
          orders = controls(record, qualified)
        }
        const baseline = version === 'baseline'
        if (api === 'webgl2') compare(cross, rows[key.replace('webgl2', 'webgpu')], row)
        if (version === 'weather' || (version === 'boundedTaa' && h === 1080))
          compare(prior, rows[group + (version === 'weather' ? '-bounds' : '-surface')], row)
        const image =
          comparison === null && key === api + '-' + h + '-native-baseline'
            ? null
            : compare(comparison, baseline ? rows[api + '-' + h + '-native-baseline'] : source, row)
        const decision = baseline ? null : gate(source.timing.gpu95, timing?.gpu95, image, orders)
        if (api === 'webgpu') {
          const actual = published.find((s) => s.key === key)
          near(actual.gpu.median, timing.gpu95, key)
          near(actual.sd, quality.deviation, key)
          near(actual.reveal, quality.reveal, key)
          assert.equal(actual.memory, timing.peak)
          assert.deepEqual(actual.orders, orders)
          if (decision) {
            near(actual.decision.reduction, decision.reduction, key)
            assert.deepEqual({ ...actual.decision, reduction: decision.reduction }, decision)
          } else assert.equal(actual.decision, null)
        }
        summary[key] = { ...row, orders, decision }
        console.error(key, timing?.gpu95 ?? 'no GPU time', decision?.pass ? 'accepted' : '')
      }
    }
  }
  assert.equal(Object.keys(summary).length, 35)
  if (raw) {
    // Small diagnostic captures have no committed per-frame archive. Keep their
    // results separate from the two full-sized comparisons.
    for (const h of [90, 180]) {
      let count = 0,
        contacts = 0,
        max = 0
      for (const api of ['webgpu', 'webgl2']) {
        let reference
        for (const [mode, variants] of Object.entries(treatments(h))) {
          for (const version of ['baseline', ...variants]) {
            const dir = api === 'webgpu' ? '' : 'commands/'
            const s = read(dir + [version, api, h, mode, 'capture.json'].join('/'))
            check(s, { api, height: h, mode, version }, 'capture')
            assert.equal(s.data.light, history.digest)
            assert.deepEqual(
              s.data.pixels.map((r) => [r.seq, r.cycles, r.light, r.cascades]),
              history.timeline,
            )
            if (mode === 'native' && version === 'baseline') reference = s.data.pixels
            const quality = surface(s.data, reference, masks.get(h))
            count += quality.count
            contacts += quality.contacts
            max = Math.max(max, quality.max)
          }
        }
      }
      console.error('preflight', h, { count, contacts, max })
    }
  }
  return { input: inputHash, clocks, light: history.digest, rates: history.rates.stats, summary }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.slice(2).every((k) => k === '--raw'))
  const result = audit(process.argv.includes('--raw'))
  console.log(JSON.stringify(result, null, 2))
}
