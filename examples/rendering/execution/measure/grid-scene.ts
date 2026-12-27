import { render } from '@everlight/rendering'
import {
  createRenderer,
  sceneHost,
  sceneData,
  deformationUsage,
  type RenderView,
} from '@everlight/rendering/host'
import { createDisplayGroup, characterGeometry } from '@everlight/rendering/integration'
import * as f from '@everlight/rendering/features'
import { defineMaterial, surface } from '@everlight/rendering/material'
import type { Device, TimingObservation } from '@everlight/rendering/device'
import { camera, size, grid, rider, type Config } from './grid-input'
import { checkGrid, validateGrid } from './grid-verify'
import { monitor } from './grid-upload'
import { timingBook, type TimingBook } from './timing'

function document(path: Config['path']) {
  return render.define(
    'grid',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    defineMaterial('skin', surface.of({ color: [0.8, 0.5, 0.2], reactive: 0.25 })),
    characterGeometry({ prepass: true, occlusion: false }, path === 'indexed' ? 'vertex' : path),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    f.cascadedShadows({ count: 1, resolution: 512, distance: 8, nearest: 8, cache: false }),
    f.shadowMask(),
    checkGrid,
    f.bilinearResolve(),
    f.simpleToneMap(),
    f.present(),
  )
}

export function gridScene(device: Device, config: Config, generation: number, key?: TimingBook['key']) {
  const hardware = !!key
  let layoutMs: number | undefined
  const verifyContact = rider(),
    sample = grid(config, (ms) => {
      layoutMs = ms
    })
  const renderer = createRenderer({
    device,
    deformationRetention: {},
    modules: [sceneHost(), f.shadowHost()],
  })
  const group = createDisplayGroup()
  const views: RenderView[] = []
  const plan = document(config.path)
  const monitorOf = monitor(device, hardware)
  let book: TimingBook | undefined
  let next = 0
  const step = async (tick: number) => {
    if (tick !== next++) throw Error('tick order')
    const request = { seq: tick, display: 'grid', displayGeneration: generation }
    const ledger = timingBook(
      key ?? { run: 'record', session: 'record', generation: 0 },
      hardware && device.capabilities.supports.includes('timestamps'),
    )
    book = ledger
    const numbers: number[] = []
    const began = new Map<number, number>()
    let accept = 0
    // The retention ticket owns its own idle promise. A second probe of the
    // same queue is not a join on the release handler of that first promise.
    const fences: Promise<void>[] = []
    const { begin, idle } = device
    const ownIdle = Object.getOwnPropertyDescriptor(device, 'idle')
    device.idle = () => {
      const fence = idle.call(device)
      fences.push(fence)
      return fence
    }
    device.begin = (n) => {
      began.set(n, performance.now())
      const encoder = begin.call(device, n),
        submit = encoder.submit.bind(encoder)
      encoder.submit = () => {
        ledger.submit(request, n, numbers.length, submit)
        accept = performance.now()
        numbers.push(n)
      }
      return encoder
    }
    const start = performance.now()
    const deadline = start + 14000
    let result
    try {
      const contact = verifyContact()
      if (tick) await views[0].update({ world: sample(tick) })
      const prepared = performance.now()
      const accepted = group.render({ views, seq: tick, time: tick / 60, delta: 1 / 60 })
      const upload = monitorOf.take()
      if (
        accepted.views.length !== config.views ||
        accepted.views.some((id, i) => id !== views[i].id) ||
        numbers.length !== accepted.submissions.length ||
        numbers.length < views.length ||
        accept < prepared ||
        !upload.native['scene.deformations'] ||
        !upload.bytes
      )
        throw Error('missing submission ' + JSON.stringify({ accepted, numbers, upload }))
      ledger.bind(request, numbers, accepted.submissions)
      result = {
        tick,
        ms: accept - start,
        prepare: prepared - start,
        submission: accept - prepared,
        contact,
        upload,
        accepted: accepted.submissions,
      }
    } finally {
      device.begin = begin
      if (ownIdle) Object.defineProperty(device, 'idle', ownIdle)
      else Reflect.deleteProperty(device, 'idle')
    }
    await device.idle()
    const complete = performance.now()
    await ledger.drain(() => device.timing(), deadline)
    const timing = ledger.frame(numbers, (n) => complete - began.get(n)!)
    if (
      timing.individual.some((r) => !r.view || r.missing === 'identity' || r.missing === 'lost') ||
      Object.values(ledger.anomalies).some(Boolean)
    )
      throw Error('invalid query identity or device')
    book = undefined
    // Join the recorded ticket after both clocks have been sealed. Keep the
    // outer frame deadline and propagate rejection without retiring any ticket.
    if (!fences.length) throw Error('missing retention fence ' + tick)
    await Promise.all(fences)
    const retained = deformationUsage(device)
    const evidence = []
    for (const [i, v] of views.entries()) {
      const m = v.inspect().metrics
      if (
        m['render.deformation.' + config.path] !== 1 ||
        (config.path === 'indexed' && m['render.deformation.vertex'] !== 1) ||
        (config.path !== 'indexed' && !!m['render.deformation.indexed']) ||
        m['render.deformation.history'] !== (tick ? 1 : 0) ||
        m['render.shadow.cascades.drawn'] !== 1
      )
        throw Error('route/history ' + JSON.stringify(m))
      evidence.push({
        id: v.id,
        route: config.path,
        history: m['render.deformation.history'],
        shadow: m['render.shadow.cascades.drawn'],
        bufferBytes: m['render.deformation.bytes'],
        layoutBytes: m['render.deformation.layoutBytes'],
        quality: hardware ? await validateGrid(v, i, tick, config.joints) : null,
      })
    }
    monitorOf.take()
    return {
      ...result,
      completionMs: complete - start,
      afterAcceptMs: complete - accept,
      timing: {
        gpu: timing.gpu,
        missing: timing.missing,
        individual: timing.individual,
        anomalies: ledger.anomalies,
      },
      views: evidence,
      retained,
    }
  }
  return {
    observe(observation: TimingObservation) {
      if (book) book.observe(book.key, observation)
    },
    async open() {
      const world = sample(0)
      for (let i = 0; i < config.views; i++)
        views.push(
          await renderer.view({
            id: 'eye' + i,
            document: plan,
            world,
            camera: camera(i),
            size,
            jitter: false,
            retain: true,
          }),
        )
      await device.idle()
      return { setup: monitorOf.take(), size, layoutMs }
    },
    step,
    close() {
      group.dispose()
      renderer.dispose()
      monitorOf.close()
    },
  }
}
export type GridScene = ReturnType<typeof gridScene>
export type GridFrame = Awaited<ReturnType<GridScene['step']>>
