import { z } from 'zod'
import { eventValueSchema } from '../composition/schema.js'
import { checkTree, freeze, member } from '../declarations.js'
import { id } from '../identifier.js'
import { deny } from '../network/actions.js'
import type { Result } from '../result.js'

const number = z.int().positive()
const scope = z.strictObject({
  roomId: id,
  ownerTerm: number,
  generation: number,
  session: id,
  participantId: id,
})
const header = { version: z.literal(2), scope, epoch: number }
export const submit = z.strictObject({
  ...header,
  kind: z.literal('submit'),
  sequence: number,
  id,
  value: eventValueSchema.optional(),
})
const lookup = z.strictObject({ ...header, kind: z.literal('lookup'), request: submit })
const message = z.discriminatedUnion('kind', [submit, lookup])

export type CommandScope = Readonly<z.infer<typeof scope>>
export type CommandRequest = Readonly<z.infer<typeof submit>>
export type CommandLookup = Readonly<z.infer<typeof lookup>>
export type CommandFinal = Readonly<
  {
    kind: 'final'
    step: number
    point: Readonly<{ steps: number; positionUs: number }>
  } & (
    | { status: 'applied'; inputUs: number }
    | { status: 'rejected'; inputUs: number; code: string }
    | { status: 'cancelled'; code: 'hosting.cancelled' }
  )
>
export type CommandOutcome =
  | Readonly<{ kind: 'accepted'; step: number }>
  | CommandFinal
  | Readonly<{ kind: 'notAccepted' | 'expired' | 'unknown' }>
export type CommandReply = Readonly<{
  version: 2
  scope: CommandScope
  epoch: number
  sequence: number
  requestEpoch: number
}> &
  CommandOutcome

export interface CommandConnection {
  readonly scope: CommandScope
  readonly epoch: number
  /** Submit a v2 request or look up its original, unchanged envelope. Only final applied means success. */
  exchange(input: unknown): Result<CommandReply>
  /** Disconnect without cancelling queued commands or relinquishing the seat. */
  close(): void
}

export type CommandProgress = Readonly<{
  acceptedThrough: number
  finalizedThrough: number
  halted: boolean
  retained: readonly Readonly<{ sequence: number; step: number; order: number }>[]
}>

export interface CommandHost {
  /** Inspect one participant's retained FIFO positions on the trusted host, without exposing payloads. */
  inspect(participantId: string): Result<CommandProgress>
  /** Assign an authenticated peer a fresh participant ID, retiring the previous occupant first. */
  join(seat: string, peer: string): Result<CommandConnection>
  /** Renew the active participant's connection after independently verifying their identity. */
  reconnect(participantId: string): Result<CommandConnection>
  /** Issue a lookup-only connection after verifying the identity of a former occupant. */
  history(participantId: string): Result<CommandConnection>
  /** Withdraw a former occupant's history access and release its records. IDs are never reused. */
  forget(participantId: string): Result<void>
  /** Retire all occupants and block new joins. The owner must step to finalize queued cancellations. */
  drain(): Result<void>
}

// Parse before checking the live connection. No caller-owned records or getters
// are retained, even when the original is later used on a different epoch.
export function readCommand(input: unknown): CommandRequest | CommandLookup {
  let parsed
  let version
  try {
    checkTree(input)
    version = member(input, 'version')
    parsed = message.safeParse(input)
  } catch {
    deny('schema.invalid')
  }
  if (typeof version === 'number' && version !== 2) deny('hosting.unsupported')
  if (!parsed.success) deny('schema.invalid')
  return freeze(parsed.data)
}
