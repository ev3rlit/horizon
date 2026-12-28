import { historyStep, type Transition } from '../../../packages/rendering/src/features/temporal/policy'
import { jitterOffset, jitterPhases } from '../../../packages/rendering/src/scene/camera'
import { loadEnvironment } from './environment'
import { photoDocument, photoRenderer, photoWorld, type Stage } from './photography'
import { publication } from './binding'
import { displaced } from './pressings'
import { device, checked } from '../verify-device'
import { probe } from '../p2-page'
import { audit } from '../verify-view'
import { render } from '../../../packages/rendering/src'
import { checkGlass } from '../../../packages/rendering/tests/gpu/glass.scene'
import { control } from './control'
import { buildCar, buildV4, changeWing } from './car'
import { type State, base } from './parts'
import { camera, type Shot, type Studio, sweep, motion } from './camera'
import { studio, showroom, documentFor } from './scene'
import { rallyLod } from './lod'
import { allocations, screenClock, onDisplay, editStamp } from './observation'
import limits from '../../../docs/features/procedural-modeling/verification/v3/design/limits.json'

export type Variant = 'M0R0' | 'M1R0' | 'M0R1' | 'M1R1'
export type Frame = {
  shot: Shot
  style?: Studio
  state?: Partial<State>
  sweep?: number
  motion?: number
  full?: boolean
  control?: boolean
  audit?: boolean
  preview?: boolean
}
let idx = 0
async function prepare(
  width: number,
  height: number,
  style: Studio,
  stamp = false,
  variant: Variant = 'M0R0',
  stage: Stage = 'photo',
) {
  const env = variant.endsWith('R1')
    ? await loadEnvironment(style === 'outdoor' ? 'outdoor' : 'studio')
    : null
  const jitter = !!env && stage === 'photo'
  const log = audit(device),
    memory = allocations(log.wrapped),
    renderer = env ? photoRenderer(memory.wrapped, env) : showroom(memory.wrapped)
  const build = variant.startsWith('M1') ? buildV4 : buildCar
  const make = studio(),
    car = build(),
    lod = rallyLod(car)
  let current = car
  const photo = env ? photoWorld(env, stage) : undefined
  function world(a: ReturnType<typeof car.artifact>, s: State, style: Studio, control = false) {
    const w = photo ? photo(current, a, s, style, control) : make(a, s, style)
    return stamp ? { ...w, environment: { ...w.environment, 'rally.revision': w.revision } } : w
  }
  const document = env ? photoDocument(style, env, stage) : documentFor(style)
  const view = await renderer.view({
    id: 'showroom',
    world: world(car.artifact(), base, style),
    document: stamp ? render.define('RallyRevision', document, editStamp) : document,
    camera: camera('Bfront'),
    size: [width, height],
    jitter,
  })
  let owner: ReturnType<typeof publication> | undefined
  let active: typeof car | undefined
  let transition: Transition | null = null
  let trajectory = ''
  let sampleTime = 0
  let present: ((cut: boolean) => Promise<unknown>) | undefined
  async function expose(cut: boolean) {
    const step: Transition = {
      continuity: cut ? 'cameraCut' : 'continuous',
      time: sampleTime,
      sameScope: true,
      sameProjectionModel: true,
      scale: [1, 1],
    }
    const history = historyStep(transition, step)
    view.render({ time: step.time, delta: history.delta, cut: history.cut })
    await device.idle()
    const proof = view.inspect()
    if (!proof.execution.submitted) throw Error('Missing display acknowledgement')
    transition = step
    sampleTime += 1 / 60
    return proof.frame
  }
  let previous = new Set(car.artifact().meshes)
  let pendingPreview = false
  async function draw(frame: Frame) {
    const before = performance.now()
    const sample = frame.motion === undefined ? undefined : motion(frame.motion)
    const cam =
      sample?.camera ?? (frame.sweep === undefined ? camera(frame.shot, style) : sweep(frame.sweep))
    const state = { ...base, ...sample?.state, ...frame.state, revision: ++idx }
    if (frame.preview !== undefined) {
      if (state.wideRim !== car.state.wideRim) throw Error('Wing preview must keep wheel size')
      current = changeWing(car, state, frame.preview)
    } else if (
      pendingPreview ||
      current.state.flare !== state.flare ||
      current.state.wideRim !== state.wideRim
    )
      current = state.flare || state.wideRim ? build(state) : car
    pendingPreview = !!frame.preview
    const result = sample && !frame.full ? lod.update(state, cam) : undefined
    const a = frame.control
      ? { ...control(), revision: state.revision }
      : (result?.artifact ?? current.artifact(state))
    const created = a.meshes.filter((m) => !previous.has(m)).length
    previous = new Set(a.meshes)
    let wing
    if (frame.preview !== undefined) {
      const mesh = a.instances.find((i) => i.id === 'LeftFrontFender')?.mesh
      if (!mesh) throw Error('Missing wing')
      let mm = 0
      for (let i = 0; i < mesh.positions.length; i += 3)
        mm = Math.max(mm, Math.abs(mesh.positions[i]) * 1000)
      wing = { mm, vertices: mesh.positions.length / 3 }
    }
    const prepared = world(a, state, style, frame.control)
    await view.update({ camera: cam, world: prepared })
    if (active !== current || frame.control) {
      owner?.dispose()
      active = frame.control ? undefined : current
      owner = active?.kit ? publication(displaced(active.kit.front, state.flare)) : undefined
    }
    const detailed =
      result?.full ?? (frame.preview ? changeWing(current, state, false).artifact(state) : a)
    const quality = frame.preview ? 'preview' : 'detail'
    present = async (cut: boolean) => {
      const token = owner
        ? await owner.present(current, detailed, a, quality, 1, () => expose(cut))
        : undefined
      const frame = token?.frame ?? (await expose(cut))
      const inspection = view.inspect()
      return {
        frame,
        cut,
        token,
        jitter: jitter ? jitterOffset(frame, jitterPhases(inspection.renderSize[1], height)) : [0, 0],
        probes: inspection.metrics['render.probes.faces'] ?? 0,
      }
    }
    const group =
      frame.motion !== undefined
        ? 'motion' + String(frame.full)
        : frame.sweep !== undefined
          ? 'sweep'
          : 'still'
    const first = await present(
      trajectory !== group || group === 'still' || frame.motion === 0 || frame.sweep === 0,
    )
    trajectory = group
    const inspection = view.inspect()
    if (!inspection.execution.submitted) throw Error('Missing submission')
    const writes = log.take()
    const geometryBytes = writes
      .filter((w) => /^scene\.(vertices|indices)$/.test(w.label))
      .reduce((n, w) => n + w.bytes, 0)
    const elapsed = performance.now() - before
    if (elapsed > limits.guardMs.frame) throw Error('Frame timeout')
    return {
      state,
      ...(env ? { first, environment: env.digest } : {}),
      created,
      ...(frame.audit ? { writes } : {}),
      before,
      revision: prepared.revision,
      wing,
      level: frame.full ? 0 : (result?.level ?? 0),
      geometryBytes,
      elapsed,
      frame: inspection.frame,
    }
  }
  return {
    draw,
    async warmProbe() {
      if (!env || style !== 'studio' || present) throw Error('Unexpected preparation')
      const frame = await expose(!transition)
      const faces = view.inspect().metrics['render.probes.faces'] ?? 0
      log.take()
      return { frame, faces }
    },
    async settle() {
      if (!present) throw Error('No pending shot')
      const row = await present(false)
      log.take()
      return row
    },
    async sequence() {
      const { warmup, frameMs } = limits.samples
      // A slow frame may leave the browser unable to run a local timeout.
      // Send at most one non-blocking heartbeat per second to the host watchdog.
      let sent = performance.now()
      async function present() {
        const now = await onDisplay()
        if (now - sent >= 1000) {
          void (globalThis as unknown as { motionTick(): Promise<void> }).motionTick()
          sent = now
        }
        return now
      }
      for (let i = 0; i < warmup; i++) {
        await draw({ shot: 'Bfront', motion: i })
        await present()
      }
      // Reset the trajectory and camera while preserving the resident resources.
      lod.reset()
      await draw({ shot: 'Bfront', motion: 0 })
      const timestamps = [await onDisplay()],
        frames = []
      for (let i = 0; i < frameMs; i++) {
        const frame = await draw({ shot: 'Bfront', motion: i })
        timestamps.push(await present())
        frames.push(frame)
      }
      lod.reset()
      return { warmup, frames, timestamps }
    },
    finish() {
      owner?.dispose()
      const allocation = memory.report()
      view.dispose()
      renderer.dispose()
      return { ...log.finish(), ...allocation }
    },
  }
}
export type Submission = Awaited<ReturnType<Awaited<ReturnType<typeof prepare>>['draw']>>
export type Sequence = Awaited<ReturnType<Awaited<ReturnType<typeof prepare>>['sequence']>>
let scene: Awaited<ReturnType<typeof prepare>> | undefined
Object.assign(globalThis, {
  probe,
  screenClock,
  sequence: () => checked(() => scene!.sequence()),
  glass: () =>
    checked(async () => {
      const renderer = showroom(device)
      try {
        return await checkGlass(renderer)
      } finally {
        renderer.dispose()
      }
    }),
  setup: ([w, h, style, stamp, variant, stage]: [number, number, Studio, boolean?, Variant?, Stage?]) =>
    checked(async () => {
      scene = await prepare(w, h, style, stamp, variant, stage)
    }),
  warmProbe: () => checked(() => scene!.warmProbe()),
  settle: () => checked(() => scene!.settle()),
  draw: (frame: Frame) => checked(() => scene!.draw(frame)),
  closeScene: () =>
    checked(async () => {
      const report = scene!.finish()
      scene = undefined
      return report
    }),
  release: async () => {
    await checked(() => device.idle())
    device.dispose()
  },
})
