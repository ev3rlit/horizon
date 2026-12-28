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
import type { Device } from '@everlight/rendering/device'
import { rotate, type Camera } from '@everlight/rendering/host'
import tape from './drive-input.json'
import { makeRig } from './rig'
import { stage } from './scene'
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
export function openCourse(device: Device, text: string, truck: string, matte = false) {
  const doc = get(openRecipe(text, truck))
  let active = build(doc.source, matte)
  const visits = get(
    openVisits('RedMesa', [
      ...active.land.buildings,
      ...active.land.main.anchors.filter((a) => a.id !== 'bend-01'),
    ]),
  )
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
      renderer = stage(device, session)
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
  reset()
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
      get(drive.change(next.land, opts))
      get(doc.publish(candidate, { supported, stationary: true }))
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
    let turns = Math.min(8, Math.floor(seconds * 120))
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
    seconds -= turns / 120
    if (
      (mode === 'replay' && state.step >= lastStep) ||
      trip?.progress().done ||
      state.mode !== 'drive' ||
      (mode === 'braking' && state.vMps === 0)
    ) {
      mode = 'park'
      seconds = 0
      held.clear()
    }
    return true
  }
  function pick(u: number, v: number, aspect: number) {
    if (!verified || !frame || !camera || mode !== 'park') return
    const scale = Math.tan(camera.fov / 2)
    const dir = rotate(camera.rotation, [(u * 2 - 1) * aspect * scale, (1 - v * 2) * scale, -1])
    const { land } = active
    const state = drive.state()
    let choice: Control = 'sky'
    let sourceKey = ['daylight']
    for (let d = camera.near; d < 4200; d += Math.max(0.06, d / 420)) {
      const [x, y, z] = camera.position.map((p, i) => p + dir[i] * d)
      const [cx, cy, cz] = state.carOrigin
      const dx = x - cx,
        dz = z - cz,
        a = state.yawRad
      if (
        Math.abs(dx * Math.cos(a) + dz * Math.sin(a)) < 1.1 &&
        Math.abs(dz * Math.cos(a) - dx * Math.sin(a)) < 3.1 &&
        y > cy &&
        y < cy + 2
      ) {
        sourceKey = ['pickup', 'body']
        choice = 'bed'
        break
      }
      const building = land.buildings.find(
        (b) =>
          Math.abs(x - b.x) < b.width / 2 &&
          Math.abs(z - b.z) < b.depth / 2 &&
          y > b.y &&
          y < b.y + b.height,
      )
      if (building) {
        const first = building.z - (building.bays - 1) * building.bayM * 0.5
        if (
          building.id !== 'garage' ||
          x > building.x - building.width / 2 + 0.55 ||
          Math.abs(z - first) > 1.8 ||
          y > building.y + 3
        )
          return
        sourceKey = [building.id, 'west', 'bay-1', 'door']
        choice = 'garage'
        break
      }
      if (y <= land.height(x, z)) {
        const hit = land.ground(x, z)
        if (hit.key[0] !== 'main' || !['wash', 'rise', 'bend-01', 'rock'].includes(hit.key[1])) return
        sourceKey = hit.key
        choice = 'bend'
        break
      }
    }
    const result = get(doc.locate(frame, { ...address(doc.recipe, choice), key: sourceKey }))
    return { choice, path: result.inputPaths[0].join('.'), key: result.key }
  }
  return {
    doc,
    draw,
    edit,
    tick,
    pick,
    reset,
    held,
    stationary,
    visits: visits.read,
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
      active = build(doc.source, !active.matte, active)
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
      return visits.suspend()
    },
  }
}
export type Course = ReturnType<typeof openCourse>
