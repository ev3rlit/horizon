import { z } from 'zod'
import { readWorldCommand, type WorldCommand } from '../../../src/engine/worlds/index.js'
import { errorSchema, type Result } from './core.js'
import { readAuxiliary, readOperand } from './input.js'
import { inputFile, parse, reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const sessionSchema = z.strictObject({
  kind: z.literal('everlight.live-worlds'),
  version: z.literal(1),
  port: z.int().min(1).max(65535),
  token: z.string().regex(/^[0-9a-f]{64}$/),
})
type Transport = (
  session: z.infer<typeof sessionSchema>,
  command: WorldCommand,
  signal?: AbortSignal,
) => Promise<Result<unknown>>
const reply = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), value: z.json() }),
  z.strictObject({ ok: z.literal(false), error: errorSchema }),
])

// Never accept a URL or redirect from a project. The only peer is the
// opt-in local host which issued the per-session capability file.
const sendLocal: Transport = async ({ port, token }, command, signal) => {
  const response = await fetch('http://127.0.0.1:' + port + '/api/worlds', {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(command),
  })
  if (!response.ok)
    reject('world.connection', ['arguments', 'live'], '실행 중인 월드에 연결할 수 없습니다.', {
      status: response.status,
    })
  return reply.parse(await response.json())
}
const name = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
const pinned = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}@[1-9][0-9]*$/)
  .describe('World ID@generation from list live-worlds')
const selector = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}(@[1-9][0-9]*)?$/)
function address(value: string) {
  const [id, generation] = pinned.parse(value).split('@')
  return { id, generation: Number(generation) }
}
const select = (value: string) => (value.includes('@') ? address(value) : value)
const inspect = new Set([
  'query',
  'observe',
  'list',
  'inspect',
  'profile',
  'graph',
  'trace',
  'requests',
  'diff',
])

export function liveWorldResource(send: Transport = sendLocal): Resource {
  function bind<A extends z.ZodRawShape>(
    verb: string,
    summary: string,
    identifier: z.ZodString | undefined,
    shape: A,
    translate: (id: string, args: z.output<z.ZodObject<A>>, env: Environment) => unknown,
    optional = false,
  ) {
    const args = z.strictObject({
      ...shape,
      live: text.describe('Local session descriptor within the project'),
    })
    const read = inspect.has(verb)
    return operation({
      verb,
      summary,
      ...(identifier && { id: optional ? ('optional' as const) : ('required' as const), identifier }),
      effect: read ? 'read' : 'control',
      permissions: read ? ['read', 'filesystem'] : ['read', 'filesystem', 'control'],
      args,
      result: z.json(),
      async run({ command, env }, values) {
        const { live, ...rest } = values as { live: string } & z.output<z.ZodObject<A>>
        const input = readWorldCommand(
          await translate(command.resource.id ?? '', rest as z.output<z.ZodObject<A>>, env),
        )
        const descriptor = parse(sessionSchema, await readAuxiliary(env, live, 'live'), [
          'arguments',
          'live',
        ])
        return unwrap(await send(descriptor, input, env.signal))
      },
    })
  }

  return {
    kind: 'live-world',
    aliases: ['live-worlds'],
    summary: 'Control the running multi-world session',
    operations: [
      bind(
        'list',
        'Read live worlds, generations, saved slots and recent failures',
        undefined,
        {},
        () => ({ op: 'list' }),
      ),
      bind('observe', 'Read the declaration revision and observed state', undefined, {}, () => ({
        op: 'runtime',
        request: { verb: 'observe' },
      })),
      ...(['apply', 'execute', 'query'] as const).map((verb) =>
        bind(
          verb,
          {
            apply: 'Apply a revisioned patch or pinned configuration',
            execute: 'Execute a pinned operation program',
            query: 'Read a pinned world or session query',
          }[verb],
          undefined,
          { file: inputFile('Runtime ' + verb + ' document') },
          async (_, args, env) => {
            const key = { apply: 'change', execute: 'operation', query: 'query' }[verb]
            const document = await readOperand(env, args.file, 'file')
            return document.interpret((value) =>
              readWorldCommand({ op: 'runtime', request: { verb, [key]: value } }),
            )
          },
        ),
      ),
      bind(
        'create',
        'Instantiate a definition',
        name,
        { from: name, seed: z.uint32().optional() },
        (id, { from, seed }) => ({
          op: 'create',
          definition: from,
          id,
          ...(seed !== undefined && { seed }),
        }),
      ),
      ...(
        [
          'start',
          'pause',
          'resume',
          'stop',
          'dispose',
          'reset',
          'inspect',
          'profile',
          'trace',
          'graph',
          'requests',
        ] as const
      ).map((op) =>
        bind(op, op + ' a world by ID@generation', pinned, {}, (id) => ({ op, target: address(id) })),
      ),
      bind(
        'step',
        'Advance a paused world by a number of ticks',
        pinned,
        { ticks: z.int().positive().default(1) },
        (id, { ticks }) => ({ op: 'step', target: address(id), count: ticks }),
      ),
      bind(
        'advance',
        'Fund all running virtual clocks',
        undefined,
        { seconds: z.number().nonnegative() },
        (_, args) => ({ op: 'advance', ...args }),
      ),
      bind(
        'post',
        'Queue a game input',
        pinned,
        { event: name, value: z.number().optional(), entity: name.optional() },
        (id, args) => ({ op: 'post', target: address(id), ...args }),
      ),
      bind(
        'context',
        'Set or inherit a string locally or at runtime',
        pinned,
        { key: text, value: text.optional() },
        (id, { key, value }) => ({
          op: 'context',
          ...(id && { target: address(id) }),
          changes: [value === undefined ? { kind: 'inherit', key } : { kind: 'set', key, value }],
        }),
        true,
      ),
      ...(['connect', 'disconnect'] as const).map((op) =>
        bind(op, op + ' a named route', name, { from: pinned, to: pinned }, (route, { from, to }) => ({
          op,
          route,
          from: address(from),
          to: address(to),
        })),
      ),
      bind(
        'snapshot',
        'Export a checkpoint and optionally remember a slot',
        pinned,
        { slot: name.optional() },
        (id, args) => ({ op: 'snapshot', target: address(id), ...args }),
      ),
      bind('forget', 'Release a checkpoint slot', name, {}, (slot) => ({ op: 'forget', slot })),
      bind(
        'fork',
        'Create an isolated prediction from a slot or ID@generation',
        name,
        { from: selector },
        (id, { from }) => ({ op: 'fork', source: select(from), id }),
      ),
      bind(
        'restore',
        'Load into a new ID or replace a pinned ID@generation',
        selector,
        { from: selector },
        (id, { from }) => ({
          op: 'restore',
          source: select(from),
          id: id.split('@')[0],
          ...(id.includes('@') && { replace: address(id) }),
        }),
      ),
      bind(
        'diff',
        'Compare two slots or live addresses',
        undefined,
        { from: selector, to: selector },
        (_, { from, to }) => ({ op: 'diff', before: select(from), after: select(to) }),
      ),
      bind(
        'replay',
        'Evaluate an input journal from a slot or live address',
        undefined,
        { from: selector, file: inputFile('World replay document') },
        async (_, { from, file }, env) => ({
          op: 'replay',
          source: select(from),
          replay: (await readOperand(env, file, 'file')).value,
        }),
      ),
      bind(
        'send',
        'Send a complete world command document',
        undefined,
        { file: inputFile('World command document') },
        async (_, { file }, env) => (await readOperand(env, file, 'file')).value,
      ),
    ],
  }
}
