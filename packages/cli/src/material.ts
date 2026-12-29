import { z } from 'zod'
import type {
  MaterialTool,
  MaterialToolRequest,
} from '../../rendering/src/features/material/exchange.js'
import type {
  createMaterialGraph,
  materialGraphCommandSchema,
  MaterialGraphPalette,
  MaterialGraphFile,
} from '../../rendering/src/features/material/graph.js'
import type { MaterialFunction } from '../../rendering/src/features/material/source.js'
import { readFile, runFile } from './contracts.js'
import { documents, edit, encode, expectRevision, revisionedSource } from './documents.js'
import { auxiliarySource } from './input.js'
import { checkCancelled, reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const action = z.enum(['compile', 'render', 'bake', 'profile', 'benchmark', 'optimize', 'export'])
const target = z.enum([
  'png',
  'exr',
  'ktx2',
  'json',
  'yaml',
  'typescript',
  'materialx',
  'wgsl',
  'glsl',
  'glb',
])
const call = z
  .array(text)
  .min(1)
  .max(32)
  .meta({ 'x-everlight-repeat': true, description: 'Repeat --call for each nested name' })
const fields = z.strictObject({
  file: text,
  finish: text,
  call: call.optional().meta({ 'x-everlight-repeat': true }),
})
const report = z.object({ file: text, revision: text, digest: text }).catchall(z.json())

/** Bind a trusted project catalog directly. No source, argument or working directory selects code. */
export function materialResource(
  tool?: MaterialTool,
  functions: Readonly<Record<string, MaterialFunction>> = {},
  authoring?: Readonly<{
    create: typeof createMaterialGraph
    schema: typeof materialGraphCommandSchema
    palette?: MaterialGraphPalette
    inputs?: Readonly<Record<string, number>>
  }>,
  provider?: Readonly<{
    list(options: { query?: string; after?: string; limit?: number; revision?: string }): unknown
    open(key: string, variant?: string): MaterialGraphFile
    variants(key: string): readonly string[]
  }>,
): Resource {
  function graph(finish: string, source?: unknown) {
    const host =
      authoring ??
      reject('material.unavailable', ['resource'], '머티리얼 합성 도구가 연결되지 않았습니다.')
    return host.create({ functions, palette: host.palette, finish, source })
  }
  function signature(use: string) {
    const { schema, revision, outputs } = functions[use]
    return {
      use,
      revision,
      outputs,
      ...authoring?.palette?.[use],
      options: z.toJSONSchema(schema, { io: 'input' }),
    }
  }
  async function evaluate(
    env: Environment,
    args: z.output<typeof fields>,
    options: Omit<MaterialToolRequest, 'source' | 'call' | 'finish'>,
    expected?: string,
    required = false,
  ) {
    const run =
      tool ??
      reject(
        'material.unavailable',
        ['resource'],
        '이 프로젝트의 머티리얼 함수 목록이 연결되지 않았습니다.',
      )
    const input = await revisionedSource(env, args.file)
    expectRevision(expected, input.revision, required)
    checkCancelled(env.signal)
    const result = await run({
      source: input.value,
      finish: args.finish,
      call: args.call ?? [],
      ...options,
      signal: env.signal,
    })
    checkCancelled(env.signal)
    const {
      source,
      bytes,
      planes,
      preview,
      renderDocument: _,
      ...detail
    } = input.interpret(() => unwrap(result))
    const info = {
      ...detail,
      ...(preview && { preview: { width: preview.width, height: preview.height } }),
      ...(Array.isArray(planes) && { planes: planes.map((data) => data.length) }),
      file: args.file,
      revision: input.revision,
    }
    return { input, source, bytes, info }
  }
  return {
    kind: 'material',
    summary: 'Inspect, edit and evaluate a rendering.source finish using a trusted project catalog',
    operations: [
      ...(provider
        ? [
            operation({
              verb: 'list',
              effect: 'read',
              permissions: ['read'],
              summary: 'Find project materials or list the available variants of one key',
              args: z.strictObject({
                query: text.optional(),
                after: text.optional(),
                limit: z.int().min(1).max(100).optional(),
                revision: text.optional(),
                key: text.optional(),
              }),
              result: z.json(),
              run: ({ env }, args) => {
                checkCancelled(env.signal)
                try {
                  return args.key
                    ? { key: args.key, variants: provider.variants(args.key) }
                    : provider.list(args)
                } catch (e) {
                  return reject('material.catalog', ['arguments'], String(e))
                }
              },
            }),
          ]
        : []),
      operation({
        verb: 'get',
        effect: 'read',
        permissions: ['read'],
        summary: 'List material actions, export targets and project host availability',
        args: z.strictObject({}),
        result: z.strictObject({
          installed: z.boolean(),
          graphCommand: z.json().optional(),
          actions: z.array(action),
          formats: z.array(target),
          functions: z.array(z.json()),
        }),
        run: () => ({
          installed: !!tool,
          ...(authoring && { graphCommand: z.toJSONSchema(authoring.schema, { io: 'input' }) }),
          actions: action.options,
          formats: target.options,
          functions: Object.keys(functions).sort().map(signature),
        }),
      }),
      operation({
        ...edit,
        verb: 'create',
        summary:
          'Create an empty finish or a detached copy of a project catalog key. Never overwrites files',
        args: fields.pick({ file: true }).extend({
          finish: text.optional(),
          key: text.optional(),
          variant: text.optional(),
          dryRun: z.boolean().optional(),
        }),
        result: report,
        async run({ env }, args) {
          checkCancelled(env.signal)
          if (args.variant && !args.key)
            reject('material.catalog', ['arguments', 'key'], '변형을 적용할 키를 지정하세요.')
          const source = (() => {
            if (!args.key) return
            if (!provider)
              return reject('material.unavailable', ['resource'], '프로젝트 카탈로그가 없습니다.')
            try {
              return provider.open(args.key, args.variant)
            } catch (e) {
              return reject('material.catalog', ['arguments', 'key'], String(e))
            }
          })()
          const finish =
            args.finish ??
            source?.finish ??
            reject('material.finish', ['arguments', 'finish'], '마감 이름이나 키를 지정하세요.')
          const session = graph(finish, source)
          if (source && !session.read().valid)
            reject('material.invalid', ['arguments', 'key'], '유효하지 않은 재질입니다.')
          const storage = documents(env)
          const next = encode(args.file, session.save())
          const dryRun = !!args.dryRun
          checkCancelled(env.signal)
          if (dryRun) await storage.check(args.file, null, next)
          else await storage.commit(args.file, null, next, () => checkCancelled(env.signal))
          return {
            file: args.file,
            revision: storage.revision(next),
            digest: session.read().digest,
            finish,
            dryRun,
          }
        },
      }),
      operation({
        ...readFile,
        verb: 'graph',
        summary: 'Inspect a draft, trace a node or sample a chosen output port without publishing',
        args: fields.pick({ file: true, finish: true }).extend({
          node: text.optional(),
          port: text.optional(),
          resolution: z.int().min(1).max(128).optional(),
          inputs: z.record(text, z.number()).optional(),
        }),
        result: report,
        async run({ env }, args) {
          const input = await revisionedSource(env, args.file)
          const session = input.interpret(() => graph(args.finish, input.value))
          const { digest, calls, out, issues, valid, definitions, catalog } = session.read()
          const { node, port, resolution } = args
          const tile =
            node && resolution
              ? unwrap(
                  session.inspect(node, port, {
                    width: resolution,
                    height: resolution,
                    extentM: catalog?.extentM ?? [1, 1],
                    inputs: { ...authoring?.inputs, ...args.inputs },
                    signal: env.signal,
                  }),
                )
              : undefined
          return {
            file: args.file,
            revision: input.revision,
            digest,
            valid,
            calls,
            ...(out && { out }),
            definitions,
            ...(catalog && { catalog }),
            issues,
            ...(node && { trace: session.trace(node) }),
            ...(tile && {
              preview: {
                width: tile.width,
                height: tile.height,
                linearRgba: Array.from(tile.planes[0]),
              },
            }),
          }
        },
      }),
      operation({
        ...runFile,
        verb: 'request',
        revision: true,
        argumentPermissions: { output: ['edit'] },
        summary:
          'Prepare graph, typed catalog and strict response schema for an assistant. Review its response with author material --proposal <file> --dry-run',
        args: fields.extend({ prompt: text, output: text.optional() }),
        result: report,
        async run({ env, command }, args) {
          const input = await revisionedSource(env, args.file)
          expectRevision(command.context.expectedRevision, input.revision, !!args.output)
          const session = input.interpret(() => graph(args.finish, input.value))
          const request = session.request(args.prompt, args.call)
          const detail = { file: args.file, revision: input.revision, digest: request.baseDigest }
          if (!args.output) return { ...detail, request }
          const storage =
            env.binaryFiles ??
            reject('storage.unavailable', ['arguments', 'output'], '파일 저장소가 없습니다.')
          const next = new TextEncoder().encode(encode(args.output, request))
          const response = report.parse({
            ...detail,
            output: args.output,
            outputRevision: await storage.revision(next),
          })
          checkCancelled(env.signal)
          await storage.commit(args.output, null, next, () => checkCancelled(env.signal))
          return response
        },
      }),
      operation({
        ...edit,
        verb: 'author',
        summary:
          'Review a batch with --dry-run, then apply the same commands against --expected-revision. Use --draft to store an unfinished graph',
        args: fields.pick({ file: true, finish: true }).extend({
          commands: z
            .json()
            .describe('JSON command array. See get material for graphCommand')
            .optional(),
          proposal: text.optional().describe('A material.proposal file with a pinned baseDigest'),
          reviewedDigest: text.optional().describe('Candidate digest returned by the proposal dry run'),
          dryRun: z.boolean().optional(),
          draft: z.boolean().optional(),
          digest: text.optional(),
        }),
        conditions: [
          {
            when: 'proposal',
            then: { exclude: ['commands', 'draft', 'digest'] },
            otherwise: { require: ['commands'], exclude: ['reviewedDigest'] },
          },
        ],
        result: report,
        async run({ env, command }, args) {
          const input = await revisionedSource(env, args.file)
          const dryRun = !!args.dryRun
          expectRevision(command.context.expectedRevision, input.revision, !dryRun)
          const session = input.interpret(() => graph(args.finish, input.value))
          const before = session.read().digest
          const review = args.proposal
            ? unwrap(session.review((await auxiliarySource(env, args.proposal, 'proposal')).value))
            : undefined
          if (review && !dryRun && (args.reviewedDigest !== review.after.digest || !review.after.valid))
            reject(
              'material.review',
              ['arguments', 'reviewedDigest'],
              '미리 본 유효한 변경안의 digest를 --reviewed-digest로 지정하세요.',
            )
          const commands =
            review?.proposal.commands ?? z.array(authoring!.schema).min(1).max(1024).parse(args.commands)
          const candidate =
            dryRun && review
              ? review.after
              : unwrap(session.apply(commands, review?.proposal.baseDigest ?? args.digest))
          const { valid, issues, diff, digest, source, definitions } = candidate
          if (!dryRun && !valid && !args.draft)
            reject(
              'material.invalid',
              ['arguments', 'commands'],
              '미완성 그래프입니다. --draft 옵션으로 초안을 저장할 수 있습니다.',
              {},
              issues[0],
            )
          const existing = input.value as { kind?: unknown }
          const output =
            existing.kind === 'material.graph' || definitions.length || !valid
              ? {
                  kind: 'material.graph',
                  version: 1,
                  source,
                  finish: candidate.finish,
                  definitions,
                  ...(candidate.catalog && { catalog: candidate.catalog }),
                }
              : source
          const storage = documents(env),
            next = encode(args.file, output)
          const response = report.parse({
            file: args.file,
            revision: input.revision,
            nextRevision: storage.revision(next),
            previousDigest: before,
            digest,
            dryRun,
            valid,
            issues,
            diff,
            ...(review && { title: review.proposal.title, commands: review.proposal.commands }),
            ...(dryRun && { proposal: output }),
          })
          checkCancelled(env.signal)
          if (dryRun) await storage.check(args.file, input.revision, next)
          else await storage.commit(args.file, input.revision, next, () => checkCancelled(env.signal))
          return response
        },
      }),
      operation({
        ...readFile,
        verb: 'inspect',
        summary: 'Locate a finish or nested call and its downstream uses',
        args: fields,
        result: report,
        async run({ env }, args) {
          const { info, input } = await evaluate(env, args, { action: 'inspect' })
          const signatures = [...new Set(info.calls?.map((c) => c.use))]
            .filter((use) => Object.hasOwn(functions, use))
            .map(signature)
          const prefix = (input.value as { kind?: string })?.kind === 'material.graph' ? ['source'] : []
          return {
            ...info,
            signatures,
            locations: info.calls?.map((c) => unwrap(input.span([...prefix, ...c.path]))) ?? [],
          }
        },
      }),
      operation({
        ...edit,
        verb: 'edit',
        summary: 'Preview a checked change with --dry-run, then commit against --expected-revision',
        args: fields.extend({ call, field: text, value: z.json(), dryRun: z.boolean().optional() }),
        result: report,
        async run({ env, command }, args) {
          const dryRun = !!args.dryRun
          const { source, info, input } = await evaluate(
            env,
            args,
            { action: 'edit', field: args.field, value: args.value },
            command.context.expectedRevision,
            !dryRun,
          )
          if (source === undefined) reject('material.result', ['source'], '검증한 원본이 없습니다.')
          const storage = documents(env),
            next = encode(args.file, source)
          const response = report.parse({ ...info, nextRevision: storage.revision(next), dryRun })
          checkCancelled(env.signal)
          if (dryRun) await storage.check(args.file, input.revision, next)
          else await storage.commit(args.file, input.revision, next, () => checkCancelled(env.signal))
          return response
        },
      }),
      operation({
        ...runFile,
        verb: 'run',
        revision: true,
        argumentPermissions: { output: ['edit'] },
        summary:
          'Evaluate a bounded request. Export writes only a named new file against the source revision',
        args: fields.extend({
          action,
          inputs: z.record(text, z.number()).optional(),
          resolution: z.int().min(1).max(4096).optional(),
          reference: text.optional(),
          target: target.optional(),
          acceptLoss: text.optional(),
          output: text.optional(),
        }),
        conditions: [
          {
            when: 'action',
            is: 'export',
            then: { require: ['target', 'output'] },
            otherwise: { exclude: ['target', 'output', 'acceptLoss'] },
          },
        ],
        result: report,
        async run({ env, command }, args) {
          const reference = args.reference
            ? (await auxiliarySource(env, args.reference, 'reference')).value
            : undefined
          const { info, bytes } = await evaluate(
            env,
            args,
            {
              action: args.action,
              inputs: args.inputs,
              format: args.target,
              acceptLoss: args.acceptLoss,
              output: args.output,
              resolution: args.resolution,
              reference: reference as MaterialToolRequest['reference'],
            },
            command.context.expectedRevision,
            !!args.output,
          )
          if (!args.output) return info
          if (!bytes?.length)
            return reject(
              'material.exportUnsupported',
              ['arguments', 'target'],
              '출력 형식을 지원하지 않습니다.',
            )
          const storage =
            env.binaryFiles ??
            reject('storage.unavailable', ['arguments', 'output'], '바이너리 파일 저장소가 없습니다.')
          const next = Uint8Array.from(bytes)
          const response = report.parse({
            ...info,
            output: args.output,
            byteLength: next.length,
            outputRevision: await storage.revision(next),
          })
          checkCancelled(env.signal)
          // An exporter may run for minutes. Do not publish after the input was replaced.
          const current = await revisionedSource(env, args.file)
          expectRevision(info.revision, current.revision, true)
          await storage.commit(args.output, null, next, () => checkCancelled(env.signal))
          return response
        },
      }),
    ],
  }
}
