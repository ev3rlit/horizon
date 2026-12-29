import { z } from 'zod'
import { eventValueSchema } from '../composition/schema.js'
import type { Output } from '../composition/simulation.js'
import { freeze, walkData } from '../declarations.js'
import { id } from '../identifier.js'
import { EngineFault, issue } from '../result.js'
import type { WorldHandle, WorldInspection, WorldRuntime } from './runtime.js'
import { atSaveField, type WorldInput, type WorldSnapshot } from './snapshot.js'

const maxEvents = 65536
const step = z.int().nonnegative().max(1000000)
export const worldReplaySchema = z.strictObject({
  steps: step,
  inputs: z
    .array(
      z.strictObject({
        step,
        event: id,
        value: eventValueSchema.optional(),
        target: id.optional(),
        scene: id.optional(),
      }),
    )
    .max(maxEvents),
})
export type WorldReplay = z.infer<typeof worldReplaySchema>
export type WorldRequest = Readonly<{ output: Output; scene?: string }>
export type WorldRecording = Readonly<{
  initial: WorldSnapshot
  replay: WorldReplay
  requests: WorldRequest[]
}>
export type ReplayResult = Readonly<{
  inspection: WorldInspection
  snapshot: WorldSnapshot
  requests: WorldRequest[]
}>

function invalid(code: string, path: (string | number)[] = []): never {
  throw new EngineFault(
    issue('world.' + code, { kind: 'rejection', path, context: { committed: false } }),
  )
}
export class Requests {
  private readonly rows: WorldRequest[] = []
  overflow = false
  add(row: WorldRequest) {
    if (this.rows.length === maxEvents) this.overflow = true
    else this.rows.push(row)
  }
  read() {
    if (this.overflow) invalid('requestLimit')
    return this.rows.slice()
  }
}

/** Record received inputs, including routed commands, at the boundary before
 * the next fixed step. An input at steps is still pending in the result. */
export class Journal {
  readonly requests = new Requests()
  private readonly inputs: WorldReplay['inputs'] = []
  invalidated = false
  constructor(readonly initial: WorldSnapshot) {}
  post(steps: number, { event, value, scene, target }: WorldInput) {
    if (this.inputs.length === maxEvents) this.invalidated = true
    else
      this.inputs.push({
        step: steps - this.initial.clock.steps,
        event,
        value,
        ...(scene && { scene }),
        ...(target && { target: target.id }),
      })
  }
  finish(steps: number): WorldRecording {
    if (this.invalidated) invalid('recording')
    const replay = worldReplaySchema.parse({
      steps: steps - this.initial.clock.steps,
      inputs: this.inputs,
    })
    return freeze({ initial: this.initial, replay, requests: this.requests.read() })
  }
}

export function readWorldReplay(data: unknown) {
  return atSaveField([], () => {
    walkData(data, { nodes: 4000000, depth: 8 })
    const replay = worldReplaySchema.parse(data)
    let previous = 0
    for (const [i, row] of replay.inputs.entries()) {
      if (row.step < previous || row.step > replay.steps) invalid('replay', ['inputs', i, 'step'])
      if (row.scene && row.target) invalid('replay', ['inputs', i, 'target'])
      previous = row.step
    }
    return replay
  })
}
export function play<T>(
  runtime: WorldRuntime<T>,
  data: unknown,
  source: unknown,
  observed?: (world: WorldHandle, step: number) => void,
): ReplayResult {
  const replay = readWorldReplay(source)
  const h = runtime.fork(data, 'prediction')
  let step = 0
  function advance(to: number) {
    if (observed) {
      while (step < to) {
        runtime.step(h)
        observed(h, ++step)
      }
    } else if (step < to) {
      runtime.step(h, to - step)
      step = to
    }
  }
  for (const [index, row] of replay.inputs.entries()) {
    advance(row.step)
    atSaveField(['inputs', index], () => {
      if (row.scene) {
        const place = runtime.scenes(h).find((item) => item.id === row.scene)
        if (!place) invalid('replay', ['scene'])
        runtime.postScene(place, row.event, row.value)
      } else
        runtime.post(h, row.event, row.value, row.target ? runtime.entity(h, row.target) : undefined)
    })
  }
  advance(replay.steps)
  return freeze({
    snapshot: runtime.snapshot(h),
    inspection: runtime.inspect(h),
    requests: runtime.requests(h),
  })
}
