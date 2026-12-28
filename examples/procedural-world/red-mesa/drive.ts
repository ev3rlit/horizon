import {
  openRecipe,
  type WorldSource,
  type Recipe,
  type Candidate,
  type FrameKey,
} from '@everlight/procedural-world/authoring'
import { generateTerrain, type Landscape } from '@everlight/procedural-world/terrain'
import {
  openDrive,
  openVisits,
  type DriveControl,
  type DriveSession,
  type DriveInput,
} from '@everlight/procedural-world/runtime'
import { EngineFault, type Result } from 'everlight-engine/result'
import type { ProjectEvaluation } from 'everlight-engine/modeling'
import { worldAllocations } from '@everlight/procedural-world/host'
import type { Device } from '@everlight/rendering/device'
import { rotate, type Camera } from '@everlight/rendering/host'
import tape from './drive-input.json'
import { makeRig } from './rig'
import { stage } from './scene'
import { hitWorld } from './hit'
import { createTrip } from './trip'
import type { Shot } from './camera'

export function get<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
export const args = (recipe: Recipe, name: string) =>
  recipe.nodes.find((n) => n.op === name + '@1')!.args
export const edits = {
  bend: ['align', ['anchors', 5, 'offsetM']],
  bed: ['rig', ['values', 'bedLength']],
  garage: ['build', ['overrides', 0, 'finish']],
  sky: ['daylight', ['preset']],
} as const
export type Control = keyof typeof edits
export type Mode = 'park' | 'manual' | 'replay' | 'tour' | 'braking'
export function fields(r: Recipe) {
  return {
    bend: args(r, 'align').anchors.find((a: { id: string }) => a.id === 'bend-01').offsetM as number,
    bed: args(r, 'rig').values.bedLength as number,
    garage: args(r, 'build').overrides[0].finish as string,
    sky: args(r, 'daylight').preset as string,
  }
}
function address(recipe: Recipe, key: Control) {
  const [op, p] = edits[key]
  const n = recipe.nodes.find((n) => n.op === op + '@1')!
  const path: (number | string)[] = [...p]
  if (key === 'bend') path[1] = n.args.anchors.findIndex((a: { id: string }) => a.id === 'bend-01')
  return { node: n.id, path, key: [n.id, key] }
}
function build(source: WorldSource, matte: boolean, previous?: SetUp, preview = false) {
  const recipe = source.recipe
  const rig = args(recipe, 'rig'),
    model = source.models[rig.asset]
  const id = JSON.stringify([recipe.assets[rig.asset].digest, rig.values])
  const evaluation =
    previous?.id === id
      ? previous.evaluation
      : get(
          model.evaluate({ ...model.source.root.values, ...rig.values }, preview, previous?.evaluation),
        )
  const vehicle =
    previous?.evaluation === evaluation && previous.matte === matte
      ? previous.vehicle
      : makeRig(evaluation.artifact, matte)
  const land = generateTerrain(recipe, previous?.land)
  return { recipe, matte, id, land, evaluation, vehicle }
}
type SetUp = {
  recipe: Recipe
  matte: boolean
  id: string
  land: Landscape
  evaluation: ProjectEvaluation
  vehicle: ReturnType<typeof makeRig>
}
type Display = ReturnType<typeof stage>
let scopeId = 0
export function openCourse(
  device: Device,
  text: string,
  truck: string,
  matte = false,
  budget = worldAllocations(device),
) {
  const doc = get(openRecipe(text, truck))
  let active = build(doc.source, matte)
  const retain = (setup: SetUp) =>
    budget.retain(setup.land, setup.vehicle.world, setup.evaluation.artifact)
  const visits = get(
    openVisits('RedMesa', [
      ...active.land.buildings,
      ...active.land.main.anchors.filter((a) => a.id !== 'bend-01'),
    ]),
  )
  let activeLease = retain(active)
  let shot: Shot = 'follow',
    mode: Mode = 'park',
    gear: DriveControl['gear'] = 'forward'
  let drive: DriveSession, display: Display, trip: ReturnType<typeof createTrip> | undefined
  let camera: Camera | undefined,
    frame: FrameKey | undefined,
    seconds = 0,
    steer = 0
  let closed = false,
    verified = false
  const held = new Set<string>()
  let start = 0,
    lastStep = tape.steps,
    sourceCut = '',
    startSpeed = 0
  type SavedRun = {
    kind: 'red-mesa-drive'
    version: 1
    rateHz: 120
    cut: string
    steps: number
    initialMps: number
    commands: DriveInput[]
  }
  function reset(next: Mode = 'park', record?: SavedRun) {
    const { spawn, initialMps } = args(active.recipe, 'drive')
    const speed = record?.initialMps ?? (next === 'replay' || next === 'tour' ? initialMps : 0)
    const session = get(
      openDrive(active.land, {
        sM: spawn.sM,
        tM: spawn.tM,
        initialMps: speed,
        cutId: doc.source.content,
        publication: doc.publication,
        scope: { id: 'drive', generation: ++scopeId },
        chassis: active.vehicle.chassis,
      }),
    )
    let renderer: Display
    try {
      if (next === 'replay') {
        for (const input of record?.commands ?? (tape.commands as DriveInput[])) {
          if (record && input.step > record.steps) throw Error('주행 기록의 마지막 틱을 벗어났습니다.')
          get(session.submit(input))
        }
      }
      renderer = stage(budget, session)
    } catch (error) {
      session.dispose()
      throw error
    }
    lastStep = record?.steps ?? tape.steps
    sourceCut = doc.source.content
    startSpeed = speed
    display?.dispose()
    drive?.dispose()
    drive = session
    display = renderer
    verified = false
    camera = frame = undefined
    gear = 'forward'
    mode = next
    seconds = 0
    steer = 0
    start = performance.now()
    trip = next === 'tour' ? createTrip(active.land, { visitYard: true, start: spawn.sM }) : undefined
    held.clear()
  }
  try {
    reset()
  } catch (error) {
    activeLease()
    doc.dispose()
    throw error
  }
  const current = () => !closed
  async function draw(
    size: readonly [number, number],
    cut = false,
    setup = active,
    authorize = current,
  ) {
    const preview = active !== setup
    if (!preview) get(await visits.focus(drive.commit()))
    if (!authorize()) return
    const seen = await display.frame(
      setup.land,
      setup.vehicle,
      fields(setup.recipe).sky === 'sunset',
      shot,
      size,
      doc.publication,
      cut,
      authorize,
      preview,
    )
    if (!seen) return
    verified = !preview
    if (verified) {
      const { camera: cam, instances, ...key } = seen
      camera = cam
      frame = { ...key, scope: doc.scope }
      get(doc.confirm(frame))
    }
    return seen
  }
  const stationary = () => drive.state().vMps === 0 && mode === 'park'
  function edit(key: Control | 'undo' | 'redo', value: unknown, preview = false) {
    if (!stationary()) throw Error('정차 후 편집할 수 있습니다.')
    const change = () => {
      if (key === 'undo') return get(doc.stageUndo())
      if (key === 'redo') return get(doc.stageRedo())
      const { node, path } = address(active.recipe, key)
      return get(doc.stage(node, path, value, preview ? 'preview' : 'detail'))
    }
    const candidate: Candidate = change()
    try {
      if (candidate.source.content === doc.source.content) {
        doc.cancel()
        return active
      }
      const next = build(candidate.source, active.matte, active, preview)
      if (preview) {
        doc.cancel()
        return next
      }
      // Validate the entire next support before advancing the control tick.
      const { rearXZ, yawRad } = drive.state()
      const opts = {
        cutId: candidate.source.content,
        publication: doc.publication + 1,
        chassis: next.vehicle.chassis,
      }
      const trial = get(openDrive(next.land, { ...opts, initialMps: 0, start: { rearXZ, yawRad } }))
      const supported =
        trial.state().contacts.every((c) => c.supported) && trial.state().mode === 'drive'
      trial.dispose()
      if (!supported) throw Error('새 지면에서 네 바퀴가 모두 지지되지 않습니다.')
      const lease = retain(next)
      try {
        get(drive.change(next.land, opts))
        get(doc.publish(candidate, { supported, stationary: true }))
      } catch (error) {
        lease()
        throw error
      }
      activeLease()
      activeLease = lease
      verified = false
      // A take must describe one source cut from spawn through the final input.
      sourceCut = drive.state().step === 0 ? doc.source.content : ''
      return (active = next)
    } catch (e) {
      doc.cancel()
      throw e
    }
  }
  function tick(elapsed: number) {
    if (mode === 'park') return false
    if (!Number.isFinite(elapsed) || elapsed < 0) throw RangeError('elapsed')
    seconds += elapsed
    let turns = Math.min(8, Math.floor(seconds * 120 + 1e-9))
    if (!turns) return false
    if (mode === 'replay') turns = Math.min(turns, lastStep - drive.state().step)
    if (mode === 'manual' || mode === 'braking') {
      const input = Number(held.has('right')) - Number(held.has('left'))
      const target = input * Math.max(0.065, 0.47 / (1 + Math.abs(drive.state().vMps) * 0.19))
      steer += Math.max(-0.01 * turns, Math.min(0.01 * turns, target - steer))
      get(
        drive.control({
          steerRad: steer,
          gear,
          throttle: held.has('up') ? 1 : 0,
          brake: mode === 'braking' || held.has('down') ? 1 : 0,
        }),
      )
    } else if (mode === 'tour' && trip) get(drive.control(trip.control(drive.state())))
    const state = get(drive.tick(turns))
    if (mode === 'replay' || mode === 'tour') gear = state.command.gear
    seconds = Math.max(0, seconds - turns / 120)
    if (
      (mode === 'replay' && state.step >= lastStep) ||
      trip?.progress().done ||
      state.mode !== 'drive' ||
      (mode === 'braking' && state.vMps === 0)
    ) {
      mode = 'park'
      seconds = 0
      held.clear()
      // Parked ticks cannot unwind the previous turn. Start the escape
      // command straight so reversing does not sweep the nose into the rock.
      if (state.mode === 'collision') steer = 0
    }
    return true
  }
  /** Consume elapsed time through separate host turns before the next presentation.
   * A slow device can drain the queue without dropping input or extrapolating the body. */
  async function advance(elapsed: number, live: () => boolean, yieldTurn: () => Promise<void>) {
    if (!tick(elapsed)) return false
    for (let i = 1; i < 15 && seconds * 120 + 1e-9 >= 1; i++) {
      await yieldTurn()
      if (!live() || !tick(0)) break
    }
    return true
  }
  function pick(u: number, v: number, aspect: number) {
    if (!verified || !frame || !camera || mode !== 'park') return
    const scale = Math.tan(camera.fov / 2)
    const dir = rotate(camera.rotation, [(u * 2 - 1) * aspect * scale, (1 - v * 2) * scale, -1])
    const marked = display.presented()
    if (!marked || !stationary()) return
    const { land } = active
    const length = Math.hypot(...dir)
    const hit = hitWorld(marked, camera.position, dir, {
      near: camera.near * length,
      far: 12000,
      origin: active.vehicle.origin,
    })
    // The terrain is a height field outside the instance table. A nearer
    // ridge must occlude a mesh even when looking down from the overlook.
    const end = (hit?.distance ?? 12000) / length
    for (let d = camera.near; d < end; d += Math.max(0.15, d / 700)) {
      const [x, y, z] = camera.position.map((p, i) => p + dir[i] * d)
      if (Math.max(Math.abs(x), Math.abs(z)) > 4096) break
      if (y < land.visible(x, z) - 0.02) return
    }
    let choice: Control
    let sourceKey: string[]
    if (!hit) {
      choice = 'sky'
      sourceKey = ['daylight']
    } else if (hit.source) {
      choice = 'bed'
      sourceKey = [
        hit.source.instance,
        ...(hit.source.element?.key.map(String) ?? []),
        String(hit.source.triangle),
      ]
    } else if (hit.mesh === 'shutter' && hit.tags?.join('/') === 'garage/west/bay-1/door') {
      choice = 'garage'
      sourceKey = [...hit.tags]
    } else if (hit.id.startsWith('road_0_')) {
      const [x, , z] = hit.position
      const ground = land.ground(x, z)
      if (ground.key[0] !== 'main' || !['wash', 'rise', 'bend-01', 'rock'].includes(ground.key[1]))
        return
      choice = 'bend'
      sourceKey = [...ground.key, hit.id, String(hit.triangle)]
    } else return
    const result = get(doc.locate(frame, { ...address(doc.recipe, choice), key: sourceKey }))
    return { choice, path: result.inputPaths[0].join('.'), key: result.key, hit }
  }
  return {
    doc,
    draw,
    edit,
    tick,
    advance,
    pick,
    reset,
    held,
    stationary,
    visits: visits.read,
    usage: budget.report,
    mode: () => mode,
    shot: () => shot,
    drive: () => drive,
    active: () => active,
    status: () => ({
      mode,
      gear,
      step: drive.state().step,
      speed: drive.state().vMps,
      stage: trip?.progress().stage,
      elapsed: performance.now() - start,
    }),
    view(s: Shot) {
      shot = s
    },
    toggleFinish() {
      const next = build(doc.source, !active.matte, active)
      const lease = retain(next)
      activeLease()
      activeLease = lease
      active = next
    },
    reverse() {
      if (stationary()) gear = gear === 'forward' ? 'reverse' : 'forward'
    },
    manual() {
      if (!verified) return
      trip = undefined
      mode = 'manual'
    },
    stop() {
      held.clear()
      trip = undefined
      mode = 'braking'
    },
    take(): SavedRun {
      const steps = drive.state().step
      if (!verified || !steps || sourceCut !== doc.source.content)
        throw Error('출발점부터 같은 월드에서 주행한 뒤 기록을 저장하세요.')
      return {
        kind: 'red-mesa-drive',
        version: 1,
        rateHz: 120,
        cut: sourceCut,
        steps,
        initialMps: startSpeed,
        commands: drive.recording().filter((c) => c.step <= steps),
      }
    },
    play(record: SavedRun) {
      if (
        !record ||
        record.kind !== 'red-mesa-drive' ||
        record.version !== 1 ||
        record.rateHz !== 120 ||
        record.cut !== doc.source.content ||
        !Number.isSafeInteger(record.steps) ||
        record.steps < 1 ||
        ![0, args(active.recipe, 'drive').initialMps].includes(record.initialMps) ||
        !Array.isArray(record.commands)
      )
        throw Error('월드 또는 입력 기록을 확인하세요.')
      reset('replay', record)
    },
    pack() {
      if (!verified) throw Error('화면 확인 후 저장할 수 있습니다.')
      return JSON.stringify(get(doc.pack()))
    },
    dispose() {
      if (closed) return
      closed = true
      display.dispose()
      drive.dispose()
      doc.dispose()
      activeLease()
      return visits.suspend()
    },
  }
}
export type Course = ReturnType<typeof openCourse>
