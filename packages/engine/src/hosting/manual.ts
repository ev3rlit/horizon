import { deadline } from '../worlds/clock.js'
import { z } from 'zod'
import type { Output } from '../composition/simulation.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { deny } from '../network/actions.js'
import { attempt, EngineFault, issue, type Result } from '../result.js'
import type { AppliedInput } from './batch.js'
import {
  readCommand,
  type CommandConnection,
  type CommandRequest,
  type CommandFinal,
  type CommandReply,
} from './commands.js'

export type JointDecision = Readonly<{
  number: number
  after: number
  rows: readonly { participantId: string; actions: readonly CommandRequest[] }[]
}>
export type DecisionResult = Readonly<{
  number: number
  status: 'waiting' | 'budget' | 'completed'
  steps: number
  positionUs: number
}>

export type Admission =
  | { kind: 'join'; seat: string; peer: string; participantId: string }
  | { kind: 'leave'; seat: string }
  | { kind: 'forget'; participantId: string }
  | {
      kind: 'submit'
      request: CommandRequest
      step: number
      receivedUs: number
      order: number
      /** Trusted ingress order when it differs from the inbox admission order. */
      receivedOrder?: number
    }

export type StepRecord = Readonly<{
  steps: number
  positionUs: number
  inputUs: number
  throughOrder: number
  decisionEnd?: number
  admissions: readonly Admission[]
  applied: readonly AppliedInput[]
  finals: readonly { seat: string; sequence: number; result: CommandFinal }[]
  values: readonly number[]
  outputs: readonly Output[]
}>

export type InputRecord = Readonly<{
  version: 1
  roomId: string
  ownerTerm: number
  generation: number
  session: string
  type: string
  seed: number
  steps: readonly StepRecord[]
  pending: readonly Admission[]
  /** The accepted but unfinished joint decision, even when every action list is empty. */
  pendingDecision?: JointDecision
  halted: boolean
}>

export interface StepControl {
  /** Timestamp a request at trusted ingress. The returned operation can only admit this exact request. */
  receive(connection: CommandConnection, request: CommandRequest): Result<() => Result<CommandReply>>
  /** Submit every required seat at a confirmed manual boundary. An empty action list is explicit neutral. */
  decide(input: JointDecision, maxSteps?: number): Result<DecisionResult>
  /** Continue a budget-limited joint decision without replacing any action. */
  resume(number: number, maxSteps?: number): Result<DecisionResult>
  /** Inspect the trusted, volatile admission and per-step trace, including empty steps. */
  record(): Result<InputRecord>
  /** Compare an earlier run on a fresh private manual room. Replay is exclusive for its lifetime. */
  replay(record: InputRecord): Result<InputRecord>
}

const decision = z.strictObject({
  number: z.int().positive(),
  after: z.int().nonnegative(),
  rows: z.array(z.strictObject({ participantId: z.string(), actions: z.array(z.unknown()) })),
})
export function parse(input: JointDecision) {
  checkTree(input)
  const parsed = decision.safeParse(input)
  if (!parsed.success) deny('schema.invalid')
  return freeze({
    ...parsed.data,
    rows: parsed.data.rows.map((row) => ({
      ...row,
      actions: row.actions.map((value) => {
        const command = readCommand(value)
        if (command.kind !== 'submit') deny('schema.invalid')
        return command
      }),
    })),
  })
}

export function jointControl(config: {
  check(): void
  position(): { steps: number; positionUs: number }
  reserve(input: JointDecision): boolean
  step(): void
  span: number
}) {
  let active: JointDecision | undefined
  let end = 0
  function status(number: number, state: DecisionResult['status']): DecisionResult {
    return freeze({ number, status: state, ...config.position() })
  }
  function validate(maxSteps: number) {
    config.check()
    if (!Number.isSafeInteger(maxSteps) || maxSteps < 0) deny('hosting.invalid')
  }
  function drive(number: number, maxSteps: number) {
    const count = Math.min(maxSteps, end - config.position().steps)
    for (let n = 0; n < count; n++) config.step()
    return status(number, config.position().steps === end ? 'completed' : 'budget')
  }
  return {
    pending: () => (active && config.position().steps < end ? active : undefined),
    boundary: () => (active ? end : undefined),
    decide: (input: JointDecision, maxSteps = config.span) =>
      attempt(() => {
        validate(maxSteps)
        const request = parse(input)
        const next = (active?.number ?? 0) + 1
        if (active?.number === request.number) {
          if (!sameData(active, request)) deny('hosting.conflict')
          return status(request.number, config.position().steps === end ? 'completed' : 'budget')
        }
        if (request.number < next) deny('hosting.expired')
        if (request.number !== next) deny('hosting.order')
        if (config.position().steps !== end) deny('hosting.busy')
        if (request.after !== end) deny('hosting.stale')
        if (!config.reserve(request)) return status(request.number, 'waiting')
        active = request
        end += config.span
        return drive(request.number, maxSteps)
      }),
    resume: (number: number, maxSteps = config.span) =>
      attempt(() => {
        validate(maxSteps)
        if (!active || number !== active.number) deny('hosting.order')
        return drive(number, maxSteps)
      }),
  }
}

// Verify receipt metadata before creating a single participant. No snapshot or
// incomplete budget request is implicitly converted into a finished replay.
export function validateTape(input: InputRecord, hz: number, span: number) {
  if (!Array.isArray(input.pending) || typeof input.halted !== 'boolean') deny('hosting.invalid')
  if (input.halted || input.pending.length || input.pendingDecision !== undefined)
    deny('hosting.unsupported')
  const joint = input.steps[0]?.decisionEnd !== undefined
  const sequences = new Map<string, number>()
  let order = 0
  const receipts = new Set<number>()
  for (const [i, row] of input.steps.entries()) {
    const divergent = (key: string): never => {
      throw new EngineFault(issue('hosting.divergence', { path: ['steps', i, key] }))
    }
    if (row.steps !== i + 1) divergent('steps')
    if (row.inputUs !== deadline(i, hz)) divergent('inputUs')
    if (row.positionUs !== deadline(i + 1, hz)) divergent('positionUs')
    if ((row.decisionEnd !== undefined) !== joint) divergent('decisionEnd')
    if (row.decisionEnd !== undefined) {
      if (row.decisionEnd !== Math.ceil((i + 1) / span) * span) divergent('decisionEnd')
      if (row.decisionEnd > input.steps.length) deny('hosting.unsupported')
    }
    if (!Array.isArray(row.admissions)) deny('hosting.invalid')
    for (const e of row.admissions) {
      if (e.kind === 'join') {
        if (sequences.has(e.participantId)) divergent('admissions')
        sequences.set(e.participantId, 0)
      }
      if (e.kind !== 'submit') continue
      if (!Number.isSafeInteger(e.step) || e.step <= i || e.order !== ++order) divergent('admissions')
      if (e.step > input.steps.length) deny('hosting.unsupported')
      const receipt = e.receivedOrder === undefined ? e.order : e.receivedOrder
      if (!Number.isSafeInteger(receipt) || receipt < 1 || receipts.has(receipt))
        divergent('receivedOrder')
      receipts.add(receipt)
      if (
        !Number.isSafeInteger(e.receivedUs) ||
        e.receivedUs < deadline(e.step - 1, hz) ||
        e.receivedUs >= deadline(e.step, hz)
      )
        divergent('receivedUs')
      const command = readCommand(e.request)
      const { roomId, ownerTerm, generation, session } = command.scope
      if (
        command.kind !== 'submit' ||
        roomId !== input.roomId ||
        ownerTerm !== input.ownerTerm ||
        generation !== input.generation ||
        session !== input.session
      )
        divergent('scope')
      // Replaying a duplicate through the idempotent command API would
      // otherwise hide a fictitious admission from the trace comparison.
      const id = command.scope.participantId
      const previous = sequences.get(id)
      if (previous === undefined || e.request.sequence !== previous + 1) divergent('admissions')
      sequences.set(id, e.request.sequence)
    }
  }
}

export function replaySteps(
  input: InputRecord,
  config: {
    join(seat: string, peer: string): string
    leave(seat: string): void
    forget(id: string): void
    submit(entry: Extract<Admission, { kind: 'submit' }>, id: string): void
    step(end?: number): StepRecord
  },
) {
  const ids = new Map<string, string>()
  const resolve = (id: string) => ids.get(id) ?? deny('hosting.stale')
  for (const [index, expected] of input.steps.entries()) {
    for (const e of expected.admissions) {
      switch (e.kind) {
        case 'join':
          ids.set(e.participantId, config.join(e.seat, e.peer))
          break
        case 'leave':
          config.leave(e.seat)
          break
        case 'forget':
          config.forget(resolve(e.participantId))
          break
        case 'submit':
          config.submit(e, resolve(e.request.scope.participantId))
          break
        default:
          deny('schema.invalid')
      }
    }
    const actual = config.step(expected.decisionEnd)
    // Addresses and epochs belong to a specific run, not to the game result.
    for (const key of [
      'steps',
      'inputUs',
      'positionUs',
      'throughOrder',
      'applied',
      'finals',
      'outputs',
      'values',
    ] as const)
      if (!sameData(expected[key], actual[key]))
        throw new EngineFault(issue('hosting.divergence', { path: ['steps', index, key] }))
  }
}
