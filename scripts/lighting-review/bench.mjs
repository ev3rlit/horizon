// Fence individual draws, measure timestamp queries in a separate pass and
// rotate the order of the controls. All raw runs stay next to the summary.
import { execFileSync } from 'node:child_process'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { fingerprint, json, sha } from '../sequence/store.mjs'
import { highlandGroups } from './highlands.mjs'

const highlands = process.argv.includes('--highlands')
const out = process.env.OUT ?? (highlands ? 'artifacts/highland-bench' : 'artifacts/light-bench')
const ids = highlands ? highlandGroups.map((g) => g.file) : ['09-black-mountains']
const frames = highlands ? 96 : 384
const queries = highlands ? 16 : 32
const configurations = highlands
  ? ['base', 'scans-off']
  : ['base', 'draft', 'scans-off', 'rocks-compact']
const worlds = async () => {
  const hashes = await Promise.all(ids.map(async (id) => sha(await readFile('worlds/' + id + '.json'))))
  return highlands ? Object.fromEntries(ids.map((id, i) => [id, hashes[i]])) : hashes[0]
}
const desert = sha(await readFile('assets/desert/local-scans/pack.json'))
const report = {
  engine: await fingerprint(),
  world: await worlds(),
  scans: highlands
    ? { desert, highlands: sha(await readFile('assets/highlands/local-scans/pack.json')) }
    : desert,
  runs: [],
  summary: [],
}
await mkdir(out, { recursive: true })
for (let pass = 0; pass < 3; pass++) {
  const rotate = (items, offset) => items.slice(offset).concat(items.slice(0, offset))
  const cases = rotate(configurations, pass % configurations.length)
  const order = rotate(ids, (pass * 2) % ids.length)
  for (const gl of pass % 2 ? [1, 0] : [0, 1]) {
    const dir = join(out, (gl ? 'webgl2' : 'webgpu') + '-' + (pass + 1))
    const metadata = join(dir, 'inputs.json')
    const inputs = { engine: report.engine, world: report.world, scans: report.scans }
    const summarize = process.argv.includes('--summarize')
    if (!summarize) {
      execFileSync(process.execPath, ['tests/profile.mjs'], {
        stdio: 'inherit',
        env: {
          ...process.env,
          OUT: dir,
          NATIVE_GPU: '1',
          WORLDS: order.join(','),
          CASES: cases.join(','),
          FRAMES: String(frames),
          WARMUP: '15',
          QUERIES: String(queries),
          WIDTH: highlands ? '1440' : '1920',
          HEIGHT: highlands ? '600' : '800',
          FIRST: '0',
          STRIDE: '1',
          STANDARD_DEPTH: '0',
          GL: String(gl),
        },
      })
    }
    const bytes = await readFile(join(dir, 'results.json'))
    const evidence = { ...inputs, results: sha(bytes) }
    if (summarize) assert.deepEqual(JSON.parse(await readFile(metadata, 'utf8')), evidence)
    else await writeFile(metadata, json(evidence))
    const { system, device, options, results } = JSON.parse(bytes)
    assert.ok(!device.software && !device.fallback && !system.emulated)
    assert.equal(device.api, gl ? 'WebGL 2' : 'WebGPU')
    assert.deepEqual(
      results.map((r) => [r.id, r.variant]),
      order.flatMap((id) => cases.map((variant) => [id, variant])),
    )
    assert.equal(options.frames, frames)
    assert.equal(options.queryCount, queries)
    if (highlands)
      assert.equal(options.timing, !device.timestamp ? 'unavailable' : gl ? 'pass-sum' : 'queue-span')
    report.system ??= system
    assert.equal(system.revision, report.system.revision)
    assert.equal(system.browser, report.system.browser)
    assert.equal(system.cpu, report.system.cpu)
    const run = {
      api: device.api,
      device: device.name,
      pass: pass + 1,
      sha256: sha(bytes),
      options,
      results: [],
    }
    for (const r of results) {
      if (highlands) {
        assert.equal(r.scans, r.variant !== 'scans-off')
        assert.ok(r.memoryBytes > 0)
      }
      assert.equal(r.calls.length, frames)
      assert.equal(r.triangles.length, frames)
      if (highlands && device.timestamp) assert.equal(r.gpu.length, queries, r.id + ' ' + r.variant)
      else assert.ok(r.gpu.length === queries || r.gpu.length === 0)
      run.results.push({
        ...(highlands ? { id: r.id, memoryBytes: r.memoryBytes } : {}),
        variant: r.variant,
        width: r.width,
        height: r.height,
        measurements: r.summary,
        gpuSamples: r.gpu.length,
        calls: Math.max(...r.calls),
        triangles: Math.max(...r.triangles),
        textures: r.stats.textures,
        geometries: r.stats.geometries,
      })
    }
    report.runs.push(run)
  }
}
assert.equal(report.engine, await fingerprint())
assert.deepEqual(report.world, await worlds())
for (const id of ids)
  for (const api of ['WebGPU', 'WebGL 2'])
    for (const variant of configurations) {
      const rows = report.runs
        .filter((r) => r.api === api)
        .map((r) => r.results.find((k) => (!highlands || k.id === id) && k.variant === variant))
      const middle = (kind, stat) => {
        const values = rows.map((r) => r.measurements[kind]?.[stat]).sort((a, b) => a - b)
        return values.every(Number.isFinite) ? +values[1].toFixed(3) : null
      }
      const max = (k) => Math.max(...rows.map((r) => r[k]))
      const throughputs = rows.map((r) => r.measurements.fps).sort((a, b) => a - b)
      report.summary.push({
        ...(highlands
          ? {
              id,
              fps: +throughputs[1].toFixed(2),
              memoryMiB: Math.ceil(max('memoryBytes') / 1048576),
              complete50: middle('complete', 'p50'),
            }
          : {}),
        api,
        variant,
        width: rows[0].width,
        height: rows[0].height,
        frame50: middle('frame', 'p50'),
        frame95: middle('frame', 'p95'),
        gpu50: middle('gpu', 'p50'),
        gpu95: middle('gpu', 'p95'),
        cpu50: middle('cpu', 'p50'),
        calls: max('calls'),
        triangles: max('triangles'),
        textures: max('textures'),
        geometries: max('geometries'),
      })
    }
console.table(report.summary)
await writeFile(join(out, 'bench.json'), json(report))
