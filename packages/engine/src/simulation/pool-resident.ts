import { sameData } from '../declarations.js'
import {
  Simulation,
  SimulationError,
  type Config,
  type Frame,
  type Joint,
  type Save,
  type Token,
} from './driver.js'

type Access = { reads?: readonly string[]; writes?: readonly string[]; effects?: readonly string[] }
export type PoolCommand = { slot: number; access?: Access } & (
  | { kind: 'reset'; config: Config }
  | { kind: 'observe' }
  | { kind: 'step'; token: Token; actions: Joint }
)
export type PoolRow =
  { slot: number; ok: true; value: Frame } | { slot: number; ok: false; error: string; last?: Token }

export type Command = PoolCommand | { kind: 'release'; slot: number }
export type ResultRow = PoolRow | { slot: number; ok: true; value: undefined }
export type Journal = { saved: Save; frame: Frame; steps: { actions: Joint; frame: Frame }[] }
export type Work = {
  command: Command
  world: string
  generation: number
  recover?: Journal
  checkpointEvery: number
}
export type Reply = { row: ResultRow; recovered?: Token; saved?: Save; isolate?: boolean }
export type Request = { request: number; jobs: Work[] }
export type Response = { request: number; rows: Reply[]; computeMs: number; thread: number }

// Only a new routing generation may change on recovery. Never publish replayed
// rewards to the recipient of the original transitions.
function replay(sim: Simulation, journal: Journal) {
  const verify = (actual: Frame, expected: Frame) => {
    const token = { ...expected.token, generation: actual.token.generation }
    if (!sameData(actual, { ...expected, token })) throw new Error('simulation.diverged')
    return actual.token
  }
  let token = verify(sim.restore(journal.saved), journal.frame)
  for (const step of journal.steps) token = verify(sim.step(token, step.actions), step.frame)
  return token
}

// The same owner runs in the serial reference and in each Node worker.
// There are no live external subscriptions or effect dispatchers here.
export function resident(thread: number) {
  const slots = new Map<number, Simulation>()
  function release(slot: number) {
    slots.get(slot)?.dispose()
    slots.delete(slot)
  }
  function run({ command, generation, world, recover, checkpointEvery }: Work): Reply {
    const { slot } = command
    if (command.kind === 'release') {
      release(slot)
      return { row: { slot, ok: true, value: undefined } }
    }
    const existing = slots.get(slot)
    const sim = existing ?? new Simulation(world, generation)
    let recovered: Token | undefined
    let committed = false
    try {
      if (recover) recovered = replay(sim, recover)
      const value =
        command.kind === 'reset'
          ? sim.reset(command.config)
          : command.kind === 'step'
            ? sim.step(command.token, command.actions)
            : sim.observe()
      committed = true
      slots.set(slot, sim)
      const checkpoint =
        command.kind === 'reset' ||
        (command.kind === 'step' && value.token.decision % checkpointEvery === 0)
      return {
        row: { slot, ok: true, value },
        recovered,
        saved: checkpoint ? sim.snapshot() : undefined,
      }
    } catch (cause) {
      const isolate =
        committed ||
        (!!recover && !recovered) ||
        !(cause instanceof SimulationError) ||
        cause.quarantined
      if (isolate || (!existing && !recovered)) {
        slots.delete(slot)
        sim.dispose()
      } else if (recovered) slots.set(slot, sim)
      const error =
        cause instanceof SimulationError
          ? cause.code
          : cause instanceof Error
            ? cause.message
            : 'simulation.failure'
      return { row: { slot, ok: false, error }, recovered, isolate }
    }
  }
  return {
    run({ request, jobs }: Request): Response {
      const start = performance.now()
      const rows = jobs.map(run)
      return { request, rows, computeMs: performance.now() - start, thread }
    },
    close() {
      for (const slot of slots.keys()) release(slot)
    },
  }
}
