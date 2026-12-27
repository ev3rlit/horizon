import type { CommandLookup, CommandRequest } from './commands.js'
import type { SpectatorCursor } from './spectator.js'
import type { ServerRoom } from './server-room.js'
import type { Result } from '../result.js'

/** A server-only deployment descriptor. Keep credentials outside the room configuration. */
export type RoomAssignment = Readonly<{
  roomId: string
  type: string
  recovery: 'volatile' | 'durable'
  mode: 'create' | 'resume'
  data?: unknown
}>

/** Routing epoch, independent of the storage revision and the worker's game connection. */
export type WorkerAddress = Readonly<{
  roomId: string
  ownerTerm: number
  generation: number
  worker: number
}>

export type WorkerBudget = Readonly<{
  maxSteps: number
  pending: number
  outputs: number
}>

export interface ResidentRoom extends ServerRoom {
  /** Count reservations and unacknowledged effects before admitting new input. */
  pressure(): { pending: number; outputs: number } | Promise<{ pending: number; outputs: number }>
  /** Run a trusted driver operation within the step budget, carrying unspent time forward. */
  control(input: unknown, budget: WorkerBudget): Result<unknown> | Promise<Result<unknown>>
}

/** Install one room from a server-selected module. The clock reports each request's original ingress time. */
export type WorkerRoomFactory = (
  assignment: RoomAssignment,
  context: Readonly<{ nowUs: () => number; budget: WorkerBudget }>,
) => Result<ResidentRoom> | Promise<Result<ResidentRoom>>

export type Operation =
  | { kind: 'open'; assignment: RoomAssignment }
  | { kind: 'join'; seat: string; peer: string; participantId?: string }
  | { kind: 'exchange'; seat: string; input: CommandRequest | CommandLookup }
  | { kind: 'poll'; seat: string; peer: string; after?: SpectatorCursor }
  | { kind: 'revoke' | 'detach'; seat: string }
  | { kind: 'control'; input: unknown }
  | { kind: 'close' }

export type Work = Readonly<{
  address: WorkerAddress
  request: number
  atUs: number
  op: Operation
}>
export type Reply = Pick<Work, 'address' | 'request'> & { result: Result<unknown> }
export type Startup = { module: string; budget: WorkerBudget }
