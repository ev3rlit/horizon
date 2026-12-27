import { z } from 'zod'
import { EngineFault, issue } from './core-command.js'
import { identifier, type Environment } from './protocol.js'
import { operation, Registry, type Call, type Resource } from './registry.js'

const ref = identifier.describe('Original request reference returned by get interfaces')
const inspect = z.strictObject({
  ref: ref.optional(),
  events: z.boolean().optional().describe('Read public event history without acknowledging it'),
})
const submit = z.strictObject({
  basis: identifier.describe('Current basis from inspect interface'),
  inputId: identifier.describe(
    'New input ID beginning with in-. Keep it and the original arguments on retry.',
  ),
  action: identifier.describe('Action ID in the current public observation'),
  value: z.int().describe('Explicit integer in the range and unit of the selected action'),
})

export type InterfaceRequest = { readOnly: boolean } & (
  | { op: 'list' }
  | ({ op: 'read'; id: string } & z.output<typeof inspect>)
  | ({ op: 'run'; id: string } & z.output<typeof submit>)
  | { op: 'resolve'; id: string; ref: string }
)
export type InterfaceExchange = (
  request: InterfaceRequest,
  env: Environment,
) => Promise<unknown> | unknown

const listing = z.array(
  z.strictObject({
    id: identifier,
    target: identifier,
    canSubmit: z.boolean(),
    canResolve: z.boolean(),
    refs: z.array(identifier),
  }),
)
// The owner selects fields, units and verdicts under the current policy. Transport
// validation does not load a declaration or reconstruct the owner's observation.
const projection = z.record(z.string(), z.json())
const rejection = z.object({
  ok: z.literal(false),
  error: z.object({
    code: z.enum(['interface.denied', 'interface.argument', 'interface.conflict', 'interface.stale']),
  }),
})
const success = z.strictObject({ ok: z.literal(true), value: z.json() })
const read = { permissions: ['read'], effect: 'read' } as const
const write = { permissions: ['read', 'control'], effect: 'control' } as const

function argument(): never {
  throw new EngineFault(issue('interface.argument', { kind: 'rejection', phase: 'validation' }))
}

export function interfaceResource(exchange?: InterfaceExchange): Resource {
  async function send({ env }: Call, request: InterfaceRequest) {
    const unavailable = new EngineFault(issue('interface.unavailable'))
    if (!exchange) throw unavailable
    let result: unknown
    try {
      result = await exchange(request, env)
    } catch {
      throw unavailable
    }
    const rejected = rejection.safeParse(result)
    if (rejected.success) {
      const code = rejected.data.error.code
      if (code === 'interface.argument') argument()
      throw new EngineFault(issue(code, { kind: 'rejection' }))
    }
    const response = success.safeParse(result)
    if (!response.success) throw unavailable
    return response.data.value
  }
  return {
    kind: 'interface',
    aliases: ['interfaces'],
    summary: 'Public observations and actions on an already connected execution',
    identifier: identifier.describe('Execution ID from get interfaces on this connection'),
    operations: [
      operation({
        ...read,
        verb: 'get',
        summary:
          'List connected executions and visible request references. Use inspect interface <id> next.',
        args: z.strictObject({}),
        result: listing,
        run: (call) => send(call, { op: 'list', readOnly: !call.env.permissions.includes('control') }),
      }),
      operation({
        ...read,
        verb: 'inspect',
        id: 'required',
        summary:
          'Read current values and actions, an existing result (--ref), or events. Read-only never settles an order.',
        args: inspect,
        conditions: [{ when: 'ref', then: { exclude: ['events'] } }],
        result: projection,
        run: (call, args) =>
          send(call, {
            op: 'read',
            id: call.command.resource.id!,
            ...args,
            readOnly: !call.env.permissions.includes('control'),
          }),
      }),
      operation({
        ...write,
        verb: 'run',
        id: 'required',
        summary:
          'Submit a direct action using its basis and a new input ID. For an existing order use inspect --ref.',
        args: submit,
        result: projection,
        run: (call, args) => {
          if (!args.inputId.startsWith('in-') || args.inputId.length < 4) argument()
          return send(call, { op: 'run', id: call.command.resource.id!, ...args, readOnly: false })
        },
      }),
      operation({
        ...write,
        verb: 'resolve',
        id: 'required',
        summary: 'Reconcile an original receipt with delegated permission. Never submit a new order.',
        args: z.strictObject({ ref }),
        result: z.strictObject({
          id: identifier,
          ref,
          recordRevision: z.int().positive(),
          status: identifier,
        }),
        run: (call, args) =>
          send(call, { op: 'resolve', id: call.command.resource.id!, ...args, readOnly: false }),
      }),
    ],
  }
}

/** Bind a single authenticated owner channel. Only Interface operations and their help are registered. */
export function createInterfaceRegistry(exchange: InterfaceExchange): Registry {
  return playerRegistry(interfaceResource(exchange))
}

/** Restrict either authenticated transport to its own resource set and public errors. */
export function playerRegistry(...resources: Resource[]): Registry {
  const cliPolicy: NonNullable<Registry['cliPolicy']> = {
    helpCommand: ['get', 'interface'],
    globalFlags: [
      '--request-id',
      '--json',
      '--format',
      '--timeout',
      '--non-interactive',
      '--read-only',
      '--help',
    ],
    publicIssue: ({ code, kind, phase }) => issue(code, { kind, phase }),
  }
  return Object.assign(new Registry(...resources), { cliPolicy })
}
