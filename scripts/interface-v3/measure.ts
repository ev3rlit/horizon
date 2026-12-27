// CPU preparation and hit-test samples. These are not device/display timings.
import { ui } from 'everlight-engine/ui'
import type { Result } from 'everlight-engine/result'
import { editDocument } from 'everlight-engine/ui/authoring'
import { layoutFrame } from '@everlight/game-ui/portable'
import { hitFrame, marker, type SurfaceView } from '@everlight/game-ui/gpu'
import { workspace, sample, catalog } from '../../examples/interface-v3/fleet.js'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

const fixture = JSON.parse(
  readFileSync('docs/features/semantic-spatial-interface/v3/contract-cases.json', 'utf8'),
).measurement
const out =
  'artifacts/semantic-spatial-interface/v3/authoring/' + new Date().toISOString().replaceAll(':', '-')
const samples = ['values', 'widths', 'cameraX', 'review'] as const
const modes = process.argv.includes('--persistent')
function valid<T>(r: Result<T>) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}

function run(name: (typeof samples)[number]) {
  let compiles = 0,
    generated = 0,
    permissions = 0
  const open = () => {
    compiles++
    return valid(ui.compile(workspace, catalog))
  }
  const plan = open()
  const placements = ['left', 'right', 'hud', 'world']
  const views = placements.map((placement) => {
    const session = valid(valid(plan.prepare({ inputs: sample }, { placement })).commit())
    let layouts = 0
    const draw = (width: number) => {
      layouts++
      return layoutFrame(session.read(), width, 120)
    }
    const initial = draw(120)
    return { session, draw, initial, stats: () => ({ ...session.inspect(), layouts }) }
  })
  const doc = valid(editDocument(workspace, { catalog, allowed: () => true }))
  const propose = () => {
    generated++
    return {
      commandId: 'review',
      scope: 'placement' as const,
      document: workspace.id,
      baseRevision: 0,
      path: ['placements', 'world', 'overrides', 'width'],
      before: 120,
      after: 96,
    }
  }
  const command = propose()
  let authorized = true
  const review = valid(
    doc.reviewer((action, c) => {
      if (action === 'read') permissions++
      return (
        authorized && c.scope === 'placement' && c.path.join('.') === 'placements.world.overrides.width'
      )
    })(command),
  )
  const stamp = { run: 'camera', view: 'driver', generation: 1, frame: 0 }
  const pixels = new Float32Array(960 * 540)
  const results: number[] = []
  const before = views.map((v) => v.stats()),
    compiled = compiles,
    proposals = generated
  const started = performance.now()
  for (let i = 0; i < 8; i++) {
    if (name === 'values') {
      const current = fixture.values[i]
      for (const n of [0, 2, 3]) {
        valid(views[n].session.update({ ...sample, a: { ...sample.a, current } }))
        const frame = views[n].draw(120)
        const m = frame.items.find((item) => item.role === 'meter')!
        const fill = frame.items.find((item) => item.key.endsWith('/level'))!
        results.push(Number(m.value), fill.width)
      }
    } else if (name === 'widths') {
      const width = fixture.widths[i]
      const frame = views[3].draw(width)
      results.push(frame.items.at(-1)!.width, Number(!!hitFrame(frame, { x: 108, y: 106 })))
    } else if (name === 'cameraX') {
      const x = fixture.cameraX[i],
        stable = [1, 0, 0, 0, 0, 16 / 9, 0, 0, 0, 0, 0, -1, -x, 0, 0.1, 0]
      const camera: SurfaceView = {
        ...stamp,
        frame: i,
        stable,
        sampled: stable,
        eye: [x, 0, 0],
        viewport: { left: 0, top: 0, width: 1920, height: 1080 },
        renderExtent: [960, 540],
      }
      const point = marker(camera, [0, 0, -5], {
        ...stamp,
        frame: i,
        width: 960,
        height: 540,
        values: pixels,
      })!
      const cursor = { x: fixture.expectedX[i] + 60, y: point.y + 106 }
      results.push(
        point.x,
        point.y,
        Number(!!hitFrame(views[3].initial, { x: cursor.x - point.x, y: cursor.y - point.y })),
      )
    } else {
      const shown = valid(review.read(i % 2 === 0 ? 'diff' : 'original'))
      results.push(Number(shown.after ?? shown.before))
    }
  }
  const elapsedMs = performance.now() - started
  const changes = views.map((v, i) => ({
    evaluations: v.stats().evaluations - before[i].evaluations,
    layouts: v.stats().layouts - before[i].layouts,
  }))
  const observed = {
    compiles: compiles - compiled,
    generated: generated - proposals,
    permissions,
    changes,
  }
  const all = changes.reduce((k, v) => k + v.evaluations, 0)
  const K =
    name === 'values'
      ? observed.compiles + changes[1].evaluations + changes[1].layouts
      : name === 'review'
        ? observed.generated
        : all + changes.reduce((k, v) => k + v.layouts, 0) - (name === 'widths' ? changes[3].layouts : 0)
  if (name === 'values')
    assert.deepEqual(
      results,
      fixture.values.flatMap((v: number) =>
        Array(3)
          .fill([v, v * 1.2])
          .flat(),
      ),
    )
  if (name === 'widths')
    assert.deepEqual(
      results,
      fixture.widths.flatMap((w: number) => [w, Number(w > 108)]),
    )
  if (name === 'cameraX')
    for (let i = 0; i < 8; i++) {
      assert.ok(Math.abs(results[i * 3] - fixture.expectedX[i]) <= 1e-6)
      assert.deepEqual(results.slice(i * 3 + 1, i * 3 + 3), [540, 1])
    }
  if (name === 'review') {
    assert.deepEqual(results, [96, 120, 96, 120, 96, 120, 96, 120])
    valid(doc.apply(command))
    assert.equal(permissions, 8)
    assert.equal(review.read('diff').ok, false)
    authorized = false
    const denied = review.read('original')
    assert.ok(!denied.ok && denied.error.code === 'ui.denied')
  }
  for (const { session } of views) session.dispose()
  return { elapsedMs, K, observed, results }
}

const count = modes ? fixture.samples : 8
if (process.argv.includes('--child')) {
  const data = Object.fromEntries(
    samples.map((key) => {
      for (let i = 0; i < (modes ? fixture.warmup : 2); i++) run(key)
      const records = Array.from({ length: count }, () => run(key))
      return [
        key,
        {
          records,
          K: records.reduce((n, r) => n + r.K, 0),
          p95: modes ? records.map((r) => r.elapsedMs).sort((a, b) => a - b)[94] : null,
        },
      ]
    }),
  )
  console.log(JSON.stringify(data))
} else {
  mkdirSync(out, { recursive: true })
  const runs = Array.from({ length: modes ? fixture.runs : 1 }, () =>
    JSON.parse(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', process.argv[1], '--child', ...(modes ? ['--persistent'] : [])],
        { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
      ),
    ),
  )
  const report = {
    kind: 'cpu-only',
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    node: process.version,
    fixture,
    count,
    runs,
  }
  console.log(out)
  writeFileSync(out + '/' + (modes ? 'persistent' : 'sample') + '.json', JSON.stringify(report))
  console.log(
    'CPU only, each row excludes setup and cleanup. No display, glyph cache or device measurements.',
  )
  for (const k of samples)
    console.log(
      k,
      count,
      'samples',
      runs.map((run) => ({ K: run[k].K, p95: run[k].p95 })),
    )
}
