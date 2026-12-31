import { z } from 'zod'
import { device, input, type InputSession, type InputPermission } from './core.js'
import { auxiliarySource, readSource, source, type Source } from './input.js'
import { inputFile, identifier, reject, text, unwrap } from './protocol.js'
import { operation, type Call, type Resource } from './registry.js'
import { inputResponses, type InputResponses } from './input-responses.js'

/** A trusted local owner resolves the current generation and authorizes each operation.
 * Neither a project document nor a command can select a transport or construct a session. */
export type InputHost = (request: {
  project: string
  session: string
  generation: number
  verb: string
  resource: string
  requestId: string
  kind?: 'raw' | 'semantic'
}) =>
  | {
      generation: number
      session: InputSession
      /** Optional read-only view of the owner's committed gameplay responses. */
      responses?: InputResponses
      /** Optional, independent permission for injected samples in an isolated replay. */
      authorizeReplay?: (request: InputPermission) => boolean
      devices?: readonly { id: string; kind: string; connected: boolean; assigned?: string }[]
    }
  | undefined

const read = { permissions: ['read'], effect: 'read' } as const
const local = { generation: z.int().positive() }
const select = z.strictObject({ ...source, generation: local.generation.optional() })
const fromFile = { file: ['filesystem'], stdin: ['filesystem'] } as const
const revision = z.int().positive()
const replayKind = z.enum(['raw', 'semantic'])
const recordingScope = z.object({ scope: identifier, player: identifier, ...local })
const argsAt = { atUs: z.int().nonnegative().optional(), sequence: z.int().positive().optional() }
const selectContext = (plan: input.Plan, id?: string) =>
  plan.document.contexts.filter((context) => !id || context.id === id)

function missing(id?: string): never {
  reject('input.missing', ['resource', 'id'], '입력 대상이 없습니다.', { id: id ?? '' })
}

function bind(call: Call, host: InputHost | undefined, generation?: number) {
  const { command } = call
  const { session, project } = command.context
  if (!session || !generation)
    reject(
      'input.scope',
      ['context', 'session'],
      '실행 중인 입력은 --session과 --generation을 지정하세요.',
    )
  const { verb, arguments: args } = command
  const target = host?.({
    project,
    session,
    generation,
    verb: command.verb,
    resource: command.resource.kind,
    requestId: command.requestId,
    ...(verb === 'inject' && { kind: args.raw ? 'raw' : 'semantic' }),
    ...((verb === 'replay' || verb === 'record') && {
      kind: args.kind === 'semantic' ? 'semantic' : 'raw',
    }),
  })
  if (!target)
    reject('input.forbidden', ['context', 'session'], '로컬 입력 세션 접근이 허용되지 않습니다.')
  if (generation !== target.generation || generation !== target.session.generation)
    reject('input.generation', ['arguments', 'generation'], '입력 세션의 세대가 바뀌었습니다.')
  return {
    ...target,
    stamp: {
      session,
      generation,
      scope: target.session.scope,
      player: target.session.player,
      revision: target.session.revision,
      throughUs: target.session.throughUs,
    },
  }
}

async function subject(call: Call, host: InputHost | undefined, args: Source & { generation?: number }) {
  if (call.command.context.session || args.generation !== undefined) {
    if (args.file !== undefined || args.stdin || args.inputFormat)
      reject('input.conflict', ['arguments', 'file'], '파일과 세션 중 하나를 지정하세요.')
    const target = bind(call, host, args.generation)
    return { plan: target.session.plan, stamp: target.stamp, authorizeReplay: target.authorizeReplay }
  }
  const source = await readSource(call.env, args)
  return { plan: source.interpret((doc) => unwrap(input.compile(doc))), stamp: { source: 'file' } }
}

/** Register the device catalog, project declarations and optional local session together. */
export function inputResources(host?: InputHost): Resource[] {
  const devices = (kind: 'input-channel' | 'input-device'): Resource => ({
    kind,
    summary:
      kind === 'input-device'
        ? 'Input device definitions and active instances'
        : 'Canonical device channels',
    operations: ['get', 'describe'].map((verb) =>
      operation({
        ...read,
        verb,
        session: 'optional',
        ...(verb === 'describe' ? { id: 'required' as const } : {}),
        summary: verb === 'get' ? 'List registered definitions' : 'Describe a registered identifier',
        args: z.strictObject({ generation: local.generation.optional(), device: identifier.optional() }),
        result: z.json(),
        run(call, args) {
          const target =
            call.command.context.session || args.generation !== undefined
              ? bind(call, host, args.generation)
              : undefined
          const channels = Object.entries(target?.session.plan.catalog ?? device.catalog)
            .map(([id, channel]) => ({ ...channel, id, device: id.split('.')[0]! }))
            .filter((item) => !args.device || item.device === args.device)
          const items =
            kind === 'input-channel'
              ? channels
              : [...new Set(channels.map((c) => c.device))].map((id) => ({
                  id,
                  channels: channels
                    .filter((channel) => channel.device === id)
                    .map((channel) => channel.id),
                  ...(target?.devices && {
                    instances: target.devices.filter((instance) => instance.kind === id),
                  }),
                }))
          const id = call.command.resource.id
          return {
            ...target?.stamp,
            ...(id ? { item: items.find((item) => item.id === id) ?? missing(id) } : { items }),
          }
        },
      }),
    ),
  })
  const lookup = (
    kind: 'input-action' | 'input-context' | 'input-mapping' | 'input-plan',
  ): Resource => ({
    kind,
    summary: 'Inspect a compiled semantic input declaration',
    operations: (kind === 'input-mapping' || kind === 'input-plan'
      ? ['inspect']
      : ['get', 'describe']
    ).map((verb) =>
      operation({
        ...read,
        verb,
        session: 'optional',
        argumentPermissions: fromFile,
        ...(verb !== 'get'
          ? { id: verb === 'describe' ? ('required' as const) : ('optional' as const) }
          : {}),
        summary: 'Read the same declaration from a project file or a local runtime',
        args: select,
        result: z.json(),
        async run(call, args) {
          const { plan, stamp } = await subject(call, host, args)
          const id = call.command.resource.id
          const contexts = selectContext(plan, id)
          if (kind === 'input-action')
            return {
              ...stamp,
              ...(id
                ? { item: plan.document.actions.find((a) => a.id === id) ?? missing(id) }
                : { items: plan.document.actions }),
            }
          if (id && !contexts.length) missing(id)
          if (kind === 'input-context')
            return { ...stamp, ...(id ? { item: contexts[0] } : { items: contexts }) }
          if (kind === 'input-mapping')
            return {
              ...stamp,
              items: contexts.flatMap((c) => c.mappings.map((m) => ({ ...m, contextId: c.id }))),
            }
          return { ...stamp, contexts, dependencies: plan.dependencies, conflicts: plan.conflicts }
        },
      }),
    ),
  })
  return [
    devices('input-device'),
    devices('input-channel'),
    lookup('input-action'),
    lookup('input-context'),
    lookup('input-mapping'),
    lookup('input-plan'),
    {
      kind: 'input',
      schemas: { 'semantic-input': input.schema },
      summary: 'Compile, edit and observe semantic input on a local owner',
      operations: [
        operation({
          ...read,
          verb: 'validate',
          summary: 'Check types, channels and context dependencies',
          args: select,
          session: 'optional',
          argumentPermissions: fromFile,
          result: z.json(),
          async run(call, args) {
            const { plan, stamp } = await subject(call, host, args)
            return { ...stamp, valid: true, document: plan.document, conflicts: plan.conflicts }
          },
        }),
        ...(['preview', 'edit'] as const).map((verb) =>
          operation({
            verb,
            effect: verb,
            permissions: ['read', verb, 'filesystem'],
            session: 'required',
            summary:
              verb === 'preview'
                ? 'Validate a candidate against a pinned base'
                : 'Apply a checked input revision',
            args: z.strictObject({ ...source, ...local, base: revision }),
            result: z.json(),
            async run(call, args) {
              const declaration = await readSource(call.env, args)
              const { session, stamp } = bind(call, host, args.generation)
              const plan = declaration.interpret((raw) =>
                unwrap(session.edit(raw, args.base, verb === 'preview')),
              )
              return {
                ...stamp,
                revision: session.revision,
                document: plan.document,
                conflicts: plan.conflicts,
                preview: verb === 'preview',
              }
            },
          }),
        ),
        ...(['undo', 'redo'] as const).map((verb) =>
          operation({
            verb,
            effect: 'edit',
            permissions: ['read', 'edit'],
            session: 'required',
            summary: 'Restore the selected mapping revision as a new edit',
            args: z.strictObject({ ...local, base: revision }),
            result: z.json(),
            run(call, args) {
              const { session, stamp } = bind(call, host, args.generation)
              unwrap(session[verb](args.base))
              return { ...stamp, revision: session.revision, document: session.plan.document }
            },
          }),
        ),
        operation({
          ...read,
          verb: 'trace',
          session: 'required',
          summary: 'Read the local trace, metrics and available gameplay responses',
          args: z.strictObject({ ...local, export: z.enum(['prometheus', 'otlp']).optional() }),
          result: z.json(),
          run(call, args) {
            const { session, stamp, responses } = bind(call, host, args.generation)
            if (args.export) return unwrap(input.telemetry(session))[args.export]
            const trace = session.trace()
            return {
              ...stamp,
              trace,
              metrics: session.metrics(),
              ...(responses && { responses: inputResponses(session, trace, responses) }),
            }
          },
        }),
        operation({
          verb: 'record',
          effect: 'control',
          permissions: ['read', 'control'],
          session: 'required',
          summary: 'Capture a local input recording, optionally to a new workspace file',
          args: z.strictObject({ ...local, kind: replayKind.default('raw'), output: text.optional() }),
          argumentPermissions: { output: ['workspace', 'filesystem'] },
          result: z.json(),
          async run(call, args) {
            const target = bind(call, host, args.generation)
            const complete = target.session.recording()
            // A semantic export carries no raw commands or provider snapshots.
            const recording =
              args.kind === 'semantic'
                ? {
                    ...complete,
                    actionSchemas: complete.commands.flatMap((c) =>
                      c.kind === 'edit' ? [c.document.actions] : [],
                    ),
                    commands: [],
                    bindings: {},
                  }
                : complete
            if (args.output) {
              const files = call.env.documents
              if (!files)
                reject('input.forbidden', ['arguments', 'output'], '로컬 파일 저장 권한이 없습니다.')
              await files.commit(args.output, null, JSON.stringify(recording), () => {
                if (bind(call, host, args.generation).session !== target.session)
                  reject(
                    'input.generation',
                    ['arguments', 'generation'],
                    '세션 교체로 저장을 중단했습니다.',
                  )
              })
            }
            return {
              ...target.stamp,
              kind: args.kind,
              ...(args.output ? { output: args.output } : { recording }),
            }
          },
        }),
        operation({
          verb: 'replay',
          effect: 'execute',
          permissions: ['read', 'execute', 'filesystem'],
          session: 'optional',
          summary: 'Validate a recording in an isolated replay without dispatching gameplay effects',
          args: select.extend({
            recording: inputFile('Saved recording'),
            kind: replayKind.default('raw'),
            throughUs: z.int().nonnegative().optional(),
            speed: z.number().positive().optional(),
          }),
          positional: ['recording'],
          result: z.json(),
          async run(call, args) {
            const record = await auxiliarySource(call.env, args.recording, 'recording')
            const { plan, stamp, authorizeReplay } = await subject(call, host, args)
            const events = record.interpret((raw) => {
              // A file runs in an isolated owner without a live session, consumer or output device.
              const scope = recordingScope.safeParse(raw)
              if (!scope.success)
                reject('input.scope', ['arguments', 'recording'], '기록의 실행 범위를 확인하세요.')
              return unwrap(
                input.replay(plan, raw, {
                  ...('session' in stamp
                    ? {
                        scope: stamp.scope,
                        player: stamp.player,
                        generation: stamp.generation,
                        authorize: authorizeReplay,
                      }
                    : { ...scope.data, authorize: () => true }),
                  kind: args.kind,
                  throughUs: args.throughUs,
                  speed: args.speed,
                }),
              )
            })
            return { ...stamp, kind: args.kind, events }
          },
        }),
        operation({
          verb: 'inject',
          id: 'required',
          session: 'optional',
          effect: 'execute',
          permissions: ['read', 'control', 'execute'],
          argumentPermissions: fromFile,
          summary:
            'Request an action in a bound session, or run an isolated file with no gameplay consumer',
          args: select.extend({
            ...argsAt,
            player: identifier,
            value: z.json(),
            raw: z.boolean().optional(),
          }),
          result: z.json(),
          async run(call, args) {
            const { player, value } = args
            const actionId = call.command.resource.id!
            if (call.command.context.session || args.generation !== undefined) {
              if (args.file !== undefined || args.stdin || args.inputFormat)
                reject(
                  'input.conflict',
                  ['arguments', 'file'],
                  '실행 중인 세션과 파일을 섞을 수 없습니다.',
                )
              const { session, stamp } = bind(call, host, args.generation)
              if (!args.sequence || args.atUs === undefined)
                reject(
                  'input.order',
                  ['arguments'],
                  '실행 중인 세션에는 --sequence와 --at-us가 필요합니다.',
                )
              const data = {
                sourceId: 'cli',
                sourceEpoch: stamp.generation,
                scope: stamp.scope,
                generation: stamp.generation,
                player,
                sequence: args.sequence,
                atUs: args.atUs,
                value,
              }
              const receipt = unwrap(
                args.raw
                  ? session.injectRaw({ ...data, channel: actionId })
                  : session.inject({ ...data, actionId }),
              )
              return { ...stamp, receipt }
            }
            const { plan } = await subject(call, host, args)
            const isolated = unwrap(input.open(plan, { player, authorize: () => true, trace: true }))
            try {
              const atUs = args.atUs ?? 0
              const data = {
                sourceId: 'cli',
                sourceEpoch: 1,
                sequence: args.sequence ?? 1,
                player,
                atUs,
                value,
              }
              unwrap(
                args.raw
                  ? isolated.injectRaw({ ...data, channel: actionId })
                  : isolated.inject({ ...data, actionId }),
              )
              return { isolated: true, events: unwrap(isolated.advance(atUs)).events }
            } finally {
              isolated.close()
            }
          },
        }),
      ],
    },
  ]
}
