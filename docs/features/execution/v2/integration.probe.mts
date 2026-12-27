// Run with the rendering example's tsconfig. This is a recording-device probe, not a GPU test.
import assert from 'node:assert/strict'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createWaveField, declareWaves, waterQuery, windSea } from '@everlight/rendering/features'
import { createRenderer } from '@everlight/rendering/host'
import { createDisplayGroup } from '@everlight/rendering/integration'
import { advance, battle, take } from '../../../../examples/rendering/execution/battle.ts'
import { valley } from '../../../../examples/rendering/execution/valley.ts'
import sunset from '../../../../examples/rendering/sky/sunset.scene.ts'

async function cuts() {
  const match = battle('east')
  const device = createRecordingDevice()
  const v = await valley(match, device, 2)
  const submits = () => device.commands.filter((c) => c.kind === 'submit').length
  try {
    const snapshots = [
      [0, 0, 8333],
      [1, 8333, 16667],
    ].map(([seq, from, to]) => {
      advance(match, seq, from, to)
      const cut = take(v.binding.pin())
      return [cut.tick, cut.stamp.at, cut.stamp.revision, take(match.snapshot()).revision]
    })
    assert.deepEqual(snapshots, [
      [1, 8333, 2, 2],
      [2, 16667, 3, 5],
    ])
    const request = {
      world: v.base,
      views: v.list,
      seq: 0,
      time: 0.033,
      delta: 0,
      committedThrough: 16667,
      cycleBudget: 0,
    }
    const stale = await v.display.render({ ...request, committedThrough: 8333 })
    assert(!stale.ok && stale.error.code === 'render.staleInput')
    assert.equal(submits(), 0)
    const shown = take(await v.display.render(request))
    const accepted = submits()
    const repeated = take(await v.display.render(request))
    assert.equal(accepted, 3)
    assert.equal(submits(), accepted)
    assert.equal(repeated.execution.notices.length, 0)
    assert.equal(shown.inputTick, 2)
    const initial = shown.group.cycles.find((d) => d.id === 'sky.make')!
    assert.deepEqual([initial.parts, initial.charged], [4, 0])
    console.log(
      JSON.stringify({
        snapshots,
        stale: stale.error.code,
        accepted,
        repeated: submits() - accepted,
        initialParts: initial.parts,
        charged: initial.charged,
      }),
    )
  } finally {
    v.close()
    match.dispose()
    assert.deepEqual(device.live, [])
  }
}

function water() {
  const waves = createWaveField({
    ...declareWaves({ systems: [windSea({ wind: [9, 3], fetch: 50000 })], seed: 1 }),
    kind: 'trains',
    count: 48,
  })
  const level = 0.2,
    ground = 0.1,
    threshold = 0.11
  const query = waterQuery({ waves, level, ground })
  const depth = Array.from({ length: 601 }, (_, i) => {
    query.update(i / 60)
    const y = query.height(1.25, 1.5)
    assert.notEqual(y, null)
    return y! - ground
  })
  const deep = depth.map((v) => v > threshold)
  const changes = deep.flatMap((v, i) => (i > 0 && v !== deep[i - 1] ? [i] : []))
  assert(level - ground < threshold)
  assert.deepEqual(changes, [87, 312, 444, 565])
  const dry = waterQuery({ waves, level, ground: 0.4, agitation: 0 }).height(1.25, 1.5)
  const outside = waterQuery({ waves, level, ground, inside: 0 }).height(1.25, 1.5)
  assert.equal(dry, level)
  assert.equal(outside, null)
  console.log(
    JSON.stringify({
      fixed: level - ground,
      min: Math.min(...depth),
      max: Math.max(...depth),
      changes,
      dry,
      outside,
    }),
  )
}

const ids = ['atmosphere.sky', 'cloud.shadow', 'cloud.dome', 'lighting.environment']

// In the short case even identical views are independent. In the long case match RD-00's window.
async function sky(fps: number, budget: number, mode: 'long' | 'pair' | 'shadow') {
  const pair = mode === 'pair'
  const frames = pair ? 13 : mode === 'shadow' ? 15 : 11 * fps
  const { world, camera, document, modules } = sunset
  const device = createRecordingDevice()
  const renderer = createRenderer({ device, modules })
  const group = createDisplayGroup()
  const stats = ids.map(() => [0, 0, 0, 0])
  const at8: number[] = []
  let shared = 0
  try {
    const view = (id: string) =>
      renderer.view({ id, world, camera, document, size: [320, 180], cycleBudget: budget })
    const views = [await view('left')]
    if (pair) views.push(await view('right'))
    for (let i = 0; i < frames; i++) {
      const f = group.render({
        seq: i,
        time: i / fps,
        delta: i ? 1 / fps : 0,
        cycleBudget: pair ? 0 : budget,
        views,
      })
      if (mode !== 'long' || i >= fps) {
        shared += f.cycles.length
        for (const participant of views) {
          const report = participant.inspect()
          assert.deepEqual(report.execution.warnings, [])
          assert.equal(report.frame, i)
          const cycles = report.execution.cycles.filter((d) => ids.includes(d.id))
          assert.equal(cycles.length, ids.length)
          if (mode === 'shadow') {
            const decisions = ids.map((id) => {
              const d = cycles.find((item) => item.id === id)!
              return [d.charged, d.part, d.completed, d.reason]
            })
            console.log(JSON.stringify({ fps, budget, i, decisions }))
          }
          if (i === 8) at8.push(cycles.reduce((total, d) => total + d.charged, 0))
          for (const d of cycles) {
            const s = stats[ids.indexOf(d.id)]
            s[0] += d.charged
            s[1] += Number(d.completed === i)
            s[2] += Number(d.reason === 'reader')
            s[3] += Number(d.reason === 'budget')
          }
        }
      }
      device.clear()
    }
    assert.equal(shared, 0)
    if (pair) assert.deepEqual(at8, [3, 3])
    console.log(JSON.stringify({ fps, budget, views: views.length, shared, at8, stats }))
  } finally {
    group.dispose()
    renderer.dispose()
    assert.deepEqual(device.live, [])
  }
}

if (process.argv.includes('--long')) {
  for (const [fps, budget] of [
    [60, 3],
    [60, 2],
    [60, 4],
    [30, 5],
    [24, 6],
  ])
    await sky(fps, budget, 'long')
} else if (process.argv.includes('--shadow')) {
  for (const budget of [6, 12]) await sky(24, budget, 'shadow')
} else {
  await cuts()
  water()
  await sky(60, 3, 'pair')
}
