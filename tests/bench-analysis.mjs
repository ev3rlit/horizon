import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { arch, cpus, platform, release } from 'node:os'
import { join } from 'node:path'
import { parseWorld, surfaceAt } from 'everlight-engine/core'
import { compileExample } from '../examples/compile.mjs'
import { finishRows } from '../src/engine/drainage.ts'
import { chart, mapSource } from '../examples/studio/app/topography.ts'

// CPU work on a committed mesh, excluding asset loading, canvas upload,
// scheduling and the 3D renderer. Compare identical output at each step.
const side = 384
const warmup = 3
const repeats = 30
const out = process.env.OUT ?? 'artifacts/analysis-bench'
const device = {
  cpu: cpus()[0]?.model,
  arch: arch(),
  os: platform(),
  release: release(),
  node: process.version,
}
const worlds = []
const quantile = (times, q) => times.toSorted((a, b) => a - b)[Math.ceil(q * times.length) - 1]
for (const [id, span] of [
  ['04-stokksnes', 125],
  ['05-landmannalaugar', 8000],
]) {
  const world = parseWorld(await readFile('examples/studio/worlds/' + id + '.json', 'utf8'))
  const { terrain } = await compileExample(world)
  const [x, , z] = world.camera[0].eye
  const frame = chart(x, z, span)
  const heading = world.terrain.elevation?.dunes?.heading ?? 0
  let visits = 0
  const view = {
    level: world.water?.level,
    bed(x, z) {
      visits++
      return surfaceAt(terrain, x, z)
    },
  }
  const stages = [
    ['relief', heading],
    ['slope', heading],
    ['accumulation', heading],
    ['exposure', (heading + 180) % 360],
  ]
  const ms = { rebuild: [], reuse: [] }
  const samples = {}
  const run = (mode, pixels) => {
    visits = 0
    const start = performance.now()
    const source = mode === 'reuse' ? mapSource(view, frame, side) : null
    const times = []
    for (const [layer, direction] of stages) {
      const before = performance.now()
      const draw = source ?? mapSource(view, frame, side)
      finishRows(draw(pixels[times.length], layer, direction))
      times.push(performance.now() - before)
    }
    const total = performance.now() - start
    assert.equal(visits, side * side * (source ? 1 : stages.length))
    samples[mode] = visits
    return { total, times }
  }
  const buffers = () => stages.map(() => new Uint8ClampedArray(side * side * 4))
  const pixels = { rebuild: buffers(), reuse: buffers() }
  for (let i = -warmup; i < repeats; i++) {
    for (const mode of i % 2 ? ['reuse', 'rebuild'] : ['rebuild', 'reuse']) {
      const result = run(mode, pixels[mode])
      if (i >= 0) ms[mode].push(result)
    }
    for (let j = 0; j < stages.length; j++)
      assert.deepEqual(pixels.rebuild[j], pixels.reuse[j], stages[j][0])
  }
  const summary = {}
  for (const [mode, rows] of Object.entries(ms)) {
    const totals = rows.map((row) => row.total)
    summary[mode] = {
      samples: samples[mode],
      p50: quantile(totals, 0.5),
      p95: quantile(totals, 0.95),
      stageP50: stages.map((_, index) =>
        quantile(
          rows.map((row) => row.times[index]),
          0.5,
        ),
      ),
    }
  }
  console.log(id, summary)
  worlds.push({ id, span, stages, summary, ms })
}
await mkdir(out, { recursive: true })
await writeFile(
  join(out, 'results.json'),
  JSON.stringify({ device, side, warmup, repeats, worlds }, null, 2) + '\n',
)
