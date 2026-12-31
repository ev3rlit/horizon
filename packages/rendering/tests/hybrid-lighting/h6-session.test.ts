import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer, type RenderView, type ViewReport } from '@everlight/rendering/host'
import * as lighting from '@everlight/rendering/lighting'
import { freezeFrame } from '@everlight/rendering/offline'
import * as room from '../gpu/lighting.world'

// Record the exact boundary the host asks each encoder to submit. The device
// still validates its commands and retains one logical frame and timing set.
function recorded(compute: boolean) {
  const device = createRecordingDevice({ compute })
  const begin = device.begin
  const boundaries: number[] = []
  device.begin = (frame) => {
    const encoder = begin(frame)
    return {
      ...encoder,
      submitPending() {
        boundaries.push(device.commands.length)
        encoder.submitPending?.()
      },
    }
  }
  function draw(view: RenderView) {
    const start = device.commands.length
    boundaries.length = 0
    view.render({ time: 1, delta: 1 / 60 })
    const commands = device.commands.slice(start)
    const report = view.inspect()
    const present = commands.findIndex((c) => c.kind === 'present')
    assert.ok(present >= 0)
    assert.equal(commands.at(-1)?.kind, 'submit')
    assert.equal(commands.filter((c) => c.kind === 'submit').length, 1)
    const jobs = commands.flatMap((command, index) =>
      (command.kind === 'raster' || command.kind === 'compute') &&
      /^(probes\.|lighting\.(filter|partial|reduce|publish|hit))/.test(command.label)
        ? [{ label: command.label, index }]
        : [],
    )
    if (jobs.length) {
      assert.deepEqual(boundaries, [start + present + 1])
      assert.ok(jobs.every((job) => job.index > present))
      assert.equal(report.metrics['lighting.admitted'], 1)
    } else {
      assert.deepEqual(boundaries, [])
      assert.equal(report.metrics['lighting.admitted'], 0)
    }
    return { report, jobs: jobs.map((job) => job.label) }
  }
  return { device, draw }
}

// Synthetic delayed intervals make the admission tests independent of CPU load.
// They are not measurements of either graphics API.
function timing(report: ViewReport, frame: number, main: number): ViewReport {
  return {
    ...report,
    timing: {
      frame,
      gpu: main + 0.5,
      passes: [
        { label: 'scene.geometry', begin: 0, end: 6, milliseconds: 6 },
        { label: 'scene.lighting', begin: 5, end: main, milliseconds: main - 5 },
        { label: 'probes.face0', begin: main, end: main + 0.5, milliseconds: 0.5 },
      ],
    },
  }
}

async function setup(compute: boolean) {
  const first = recorded(compute)
  const second = recorded(compute)
  const session = lighting.projector()
  const { controller } = session
  const frame = freezeFrame(
    {
      camera: room.sphereCamera,
      world: room.sphereWorld(),
      document: room.lit('session.room'),
      size: [1920, 1080],
    },
    { time: 1, sky: { zenith: [1600, 3200, 7000], horizon: [6500, 7600, 8800] } },
  )
  const { scene } = session.project(frame, lighting.progressive())
  const recoveries: string[] = []
  const renderer = createRenderer({
    device: first.device,
    modules: session.modules,
    recover: async (reason) => {
      recoveries.push(reason)
      return second.device
    },
  })
  const a = await renderer.view({ id: 'left', ...scene })
  const b = await renderer.view({
    id: 'right',
    ...scene,
    camera: { ...scene.camera, position: [0.001, 0.6, 9] },
  })
  const dispose = () => {
    renderer.dispose()
    session.dispose()
    first.device.dispose()
    second.device.dispose()
  }
  return { first, second, a, b, renderer, recoveries, controller, dispose }
}

for (const compute of [true, false]) {
  test(
    'H6 two views present before work and share one completed cell, compute=' + compute,
    async (t) => {
      const { first, a, b, controller, dispose } = await setup(compute)
      t.after(dispose)
      const cold = first.draw(a)
      assert.deepEqual(cold.jobs, [])
      assert.equal(cold.report.metrics['lighting.cells'], 0)
      await controller.done()
      controller.observe(timing(cold.report, 1, 10))
      const initial = controller.inspect()!
      assert.equal(initial.mainGpuMs, 10)
      assert.equal(initial.refreshGpuMs, 0.5)
      const jobs: string[] = []
      for (let i = 0; i < 10; i++) {
        const draw = first.draw(i % 2 ? a : b)
        jobs.push(...draw.jobs)
        assert.equal(draw.report.metrics['lighting.cells'], 0)
        await controller.done()
        const stats = controller.inspect()!
        assert.equal(stats.views, 2)
        assert.equal(stats.demanded, initial.demanded)
        assert.equal(stats.resident, 0)
      }
      assert.deepEqual(
        jobs.filter((job) => job.startsWith('probes.face')),
        Array.from({ length: 6 }, (_, i) => 'probes.face' + i),
      )
      assert.ok(jobs.indexOf('lighting.publish') > jobs.indexOf('probes.face5'))
      assert.ok(jobs.indexOf('lighting.filter2') > jobs.indexOf('lighting.publish'))
      const ticket = (view: RenderView) => {
        const draw = first.draw(view)
        assert.equal(draw.report.metrics['lighting.cells'], 1)
        const stats = controller.inspect()!
        assert.equal(stats.published, 1)
        return stats.cells[0].ticket
      }
      const left = ticket(a)
      await controller.done()
      const right = ticket(b)
      await controller.done()
      assert.deepEqual(right, left)
      a.dispose()
      assert.equal(controller.inspect()?.views, 1)
      assert.deepEqual(ticket(b), right)
      await controller.done()
      b.dispose()
      assert.equal(controller.inspect(), undefined)
    },
  )
}

test('H6 overloaded and pending queues still present, then resume the interrupted cell', async (t) => {
  const { first, a, b, controller, dispose } = await setup(true)
  t.after(dispose)
  const { report } = first.draw(a)
  await controller.done()
  controller.observe(timing(report, 1, 15))
  // A late timer can explain the next decision, never rewrite the previous one.
  assert.equal(controller.inspect()?.budget?.reason, 'unmeasured')
  assert.deepEqual(first.draw(b).jobs, [])
  assert.equal(controller.inspect()?.budget?.reason, 'foreground')
  assert.equal(controller.inspect()?.budget?.mainMs, 15)
  assert.equal(controller.inspect()?.budget?.availableMs, 0)
  assert.ok(controller.inspect()!.demanded > 0)
  await controller.done()
  for (let i = 2; i <= 21; i++) controller.observe(timing(report, i, 10))
  const gate = Promise.withResolvers<void>()
  const idle = first.device.idle
  first.device.idle = () => gate.promise
  const pending: Promise<void>[] = []
  try {
    assert.ok(first.draw(a).jobs.includes('probes.face0'))
    assert.equal(controller.inspect()?.budget?.reason, 'ready')
    assert.equal(controller.inspect()?.budget?.availableMs, 2)
    pending.push(controller.done())
    assert.ok(first.draw(b).jobs.includes('probes.face1'))
    pending.push(controller.done())
    assert.deepEqual(first.draw(a).jobs, [])
    assert.equal(controller.inspect()?.budget?.reason, 'queue')
    pending.push(controller.done())
    assert.equal(controller.inspect()?.step, 2)
  } finally {
    first.device.idle = idle
    gate.resolve()
    await Promise.all(pending)
  }
  assert.ok(first.draw(b).jobs.includes('probes.face2'))
  await controller.done()
  assert.equal(controller.inspect()?.pins, 0)
})

test('H6 loss during the final filter rejects late completion and restores both views cold', async (t) => {
  const { first, second, a, b, renderer, recoveries, controller, dispose } = await setup(false)
  t.after(dispose)
  const { report } = first.draw(a)
  await controller.done()
  controller.observe(timing(report, 1, 10))
  for (let i = 0; i < 9; i++) {
    first.draw(i % 2 ? a : b)
    await controller.done()
  }
  const late = Promise.withResolvers<void>()
  first.device.idle = () => late.promise
  t.after(() => late.resolve())
  assert.ok(first.draw(a).jobs.includes('lighting.filter2'))
  const completion = controller.done()
  first.device.lose('device reset')
  await t.waitFor(
    () => {
      // A pending poll is expected. Avoid source parsing for every retry under tsx.
      assert.ok(renderer.device === second.device, 'waiting for replacement device')
      assert.ok(a.plan, 'waiting for left view to recover')
      assert.ok(b.plan, 'waiting for right view to recover')
    },
    { timeout: 10_000 },
  )
  assert.deepEqual(recoveries, ['device reset'])
  assert.equal(controller.inspect(), undefined)
  const restored = second.draw(a)
  assert.deepEqual(restored.jobs, [])
  assert.equal(restored.report.metrics['lighting.cells'], 0)
  await controller.done()
  late.resolve()
  await completion
  controller.observe(timing(restored.report, 1, 10))
  assert.ok(second.draw(b).jobs.includes('probes.face0'))
  await controller.done()
  const current = controller.inspect()!
  assert.equal(current.views, 2)
  assert.equal(current.published, 0)
  assert.equal(current.resident, 0)
  assert.equal(current.pins, 0)
})

test('H6 delayed whole-frame observations admit one face after a free completion and do not count twice', async (t) => {
  const { first, controller, a, dispose } = await setup(false)
  t.after(dispose)
  const { report } = first.draw(a)
  await controller.done()
  const measure = (frame: number, gpu: number) =>
    controller.observe({
      ...report,
      timing: { frame, gpu, passes: [{ label: 'main', milliseconds: null, begin: 0, end: 0 }] },
    })
  for (let i = 0; i < 240; i++) measure(Math.floor(i / 8), 20)
  const cold = controller.inspect()!
  assert.equal(cold.mainGpuMs, null)
  assert.equal(cold.mainP95, 20)
  assert.notEqual(cold.delayMs, undefined)
  const gate = Promise.withResolvers<void>()
  const idle = first.device.idle
  first.device.idle = () => gate.promise
  const pending: Promise<void>[] = []
  try {
    const firstFace = first.draw(a)
    pending.push(controller.done())
    assert.equal(firstFace.report.metrics['lighting.singleStep'], 1)
    assert.equal(firstFace.report.metrics['lighting.timerSamples'], 30)
    assert.ok(firstFace.jobs.includes('probes.face0'))
    const held = first.draw(a)
    pending.push(controller.done())
    assert.deepEqual(held.jobs, [])
  } finally {
    first.device.idle = idle
    gate.resolve()
    await Promise.all(pending)
  }
  for (let i = 30; i < 60; i++) measure(i, 17)
  const busy = first.draw(a)
  await controller.done()
  assert.equal(busy.report.metrics['lighting.singleStep'], 0)
  assert.equal(busy.report.metrics['lighting.timerSamples'], 60)
  assert.deepEqual(busy.jobs, [])
  for (let i = 60; i < 120; i++) measure(i, 11)
  assert.ok(first.draw(a).jobs.includes('probes.face1'))
  await controller.done()
})
