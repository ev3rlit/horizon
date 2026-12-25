/**
 * Declare editor workspaces of panels and layouts, and edit them with commands.
 * @module
 */
import { z } from 'zod'
import { serializeJSON } from './json.js'
import { defineWorld, type World } from './core.js'
import { passThrough, readFile } from './contracts.js'
import { document, documents, publishDocument, encode, expectRevision, preview } from './documents.js'
import { decode, readAuxiliary, readDocument, source } from './input.js'
import {
  changeWorkspace,
  defineWorkspace,
  defineWorkspaceEdit,
  workspaceSchema,
  workspaceEditSchema,
  ratio,
  side,
  type Tool,
  type Workspace,
  type WorkspaceEdit,
  type WorkspaceChange,
} from './layout.js'
import { identifier, name, parse, reject, text, type Environment } from './protocol.js'
import { operation, type Call, type Resource } from './registry.js'
import { featureSchema, featureId, worldPath } from './world.js'

export * from './layout.js'

const resolution = z.strictObject({
  id: name,
  document: name,
  status: z.enum(['viewport', 'unselected', 'pinned', 'following', 'missing']),
  target: featureId.optional(),
  feature: featureSchema.optional(),
})
async function resolveTools(env: Environment, doc: Workspace, selection?: string, allowMissing = false) {
  const worlds = new Map<string, World>()
  for (const [id, path] of Object.entries(doc.documents))
    worlds.set(id, defineWorld(await readAuxiliary(env, path, 'documents')))
  let pick: { scope: string; id: string } | undefined
  if (selection) {
    const [scope, id, ...extra] = selection.split('=')
    if (
      extra.length ||
      new Set(
        doc.objects
          .filter((item) => item.kind === 'viewport' && item.selectionScope === scope)
          .map((item) => item.document),
      ).size !== 1
    )
      reject(
        'workspace.selection',
        ['arguments', 'selection'],
        '뷰포트의 선택 범위와 구조물 ID를 scope=id 형식으로 지정하세요.',
      )
    pick = { scope, id: parse(featureId, id, ['arguments', 'selection']) }
  }
  return doc.objects.map((tool, i) => {
    const { id, document } = tool
    if (tool.kind === 'viewport') return { id, document, status: 'viewport' }
    const target =
      tool.target.kind === 'feature'
        ? tool.target.id
        : pick?.scope === tool.target.scope
          ? pick.id
          : undefined
    if (!target) return { id, document, status: 'unselected' }
    const feature = worlds.get(document)!.architecture.features.find((item) => item.id === target)
    if (!feature) {
      if (!allowMissing)
        reject(
          'workspace.target',
          ['objects', i, 'target', 'id'],
          '문서에서 고정 대상을 찾지 못했습니다.',
          { target, document },
        )
      return { id, document, status: 'missing', target }
    }
    return {
      id,
      document,
      status: tool.target.kind === 'feature' ? 'pinned' : 'following',
      target,
      feature,
    }
  })
}
const write = {
  effect: 'workspace',
  permissions: ['read', 'filesystem', 'workspace'],
  previewPermissions: preview.permissions,
} as const
const dryRun = z.boolean().describe('Preview only, without changing the workspace').optional()
const file = text.describe('Workspace JSON or YAML file')
const report = z.strictObject({
  workspace: text,
  baseRevision: identifier.nullable(),
  nextRevision: identifier,
  applied: z.boolean(),
  after: workspaceSchema,
  undo: workspaceEditSchema.optional(),
})

async function save(
  call: Call,
  path: string,
  next: Workspace,
  apply: boolean,
  base?: { revision: string; value: Workspace },
) {
  await resolveTools(call.env, next)
  const output = encode(path, next)
  const roundTrip = defineWorkspace(decode(output, path))
  if (serializeJSON(roundTrip) !== serializeJSON(next))
    reject('workspace.roundTrip', ['layout'], '저장할 배치를 다시 읽은 결과가 다릅니다.')
  const store = documents(call.env)
  const changed = !base || serializeJSON(base.value) !== serializeJSON(next)
  const nextRevision = changed ? store.revision(output) : base.revision
  const result = report.parse({
    workspace: path,
    baseRevision: base?.revision ?? null,
    nextRevision,
    applied: apply && changed,
    after: next,
    ...(base &&
      changed && {
        undo: {
          kind: 'workspace-edit',
          version: 1,
          workspace: path,
          expectedRevision: nextRevision,
          changes: [{ kind: 'replace', objects: base.value.objects, layout: base.value.layout }],
        },
      }),
  })
  await publishDocument(store, path, result.baseRevision, output, result.applied)
  return result
}
async function stage(call: Call, edit: WorkspaceEdit, kind?: 'viewport' | 'inspector') {
  const { command, env } = call
  const base = await document(env, edit.workspace, defineWorkspace)
  const apply = command.verb !== 'plan' && !command.arguments.dryRun
  const expected = command.context.expectedRevision
  if (expected && edit.expectedRevision && expected !== edit.expectedRevision)
    reject('revision.conflict', ['expectedRevision'], '명령과 배치 변경안의 기준 버전이 다릅니다.')
  expectRevision(expected ?? edit.expectedRevision, base.revision, apply)
  if (kind && !base.value.objects.some((tool) => tool.id === command.resource.id && tool.kind === kind))
    reject('workspace.tool', ['resource', 'id'], '지정한 종류의 도구를 찾을 수 없습니다.', { kind })
  const next = changeWorkspace(base.value, edit.changes)
  const result = await save(call, edit.workspace, next, apply, base)
  return command.arguments.passThrough ? { ...edit, expectedRevision: base.revision } : result
}
const workspace: Resource = {
  kind: 'workspace',
  aliases: ['workspaces', 'ws'],
  summary: 'Optional canvas, tabs and split tools for world documents',
  identifier: name,
  schemas: { workspace: workspaceSchema, 'workspace-edit': workspaceEditSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check unique tools, placements, scopes and world references',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        z.strictObject({ valid: z.literal(true), id: name, tools: z.array(resolution) }),
        workspaceSchema,
      ]),
      async run({ env }, args) {
        const doc = defineWorkspace(await readDocument(env, args))
        const tools = await resolveTools(env, doc)
        return args.passThrough ? doc : { valid: true, id: doc.id, tools }
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      id: 'optional',
      summary: 'Resolve fixed and selection-bound tools without changing the world',
      args: z.strictObject({
        file,
        selection: text.describe('Transient selection, e.g. scene=west-guard').optional(),
      }),
      result: z.strictObject({
        revision: identifier,
        workspace: workspaceSchema,
        tools: z.array(resolution),
      }),
      async run({ env, command }, args) {
        const { value, revision } = await document(env, args.file, defineWorkspace)
        if (command.resource.id && command.resource.id !== value.id)
          reject('workspace.identity', ['resource', 'id'], '작업 공간 ID가 일치하지 않습니다.')
        return {
          revision,
          workspace: value,
          tools: await resolveTools(env, value, args.selection, true),
        }
      },
    }),
    operation({
      ...readFile,
      verb: 'export',
      summary: 'Export the portable tool list and layout',
      args: z.strictObject({ file, passThrough }),
      result: workspaceSchema,
      run: async ({ env }, args) => defineWorkspace(await readDocument(env, args)),
    }),
    operation({
      ...write,
      verb: 'create',
      id: 'optional',
      summary: 'Start a workspace from a world or a saved layout',
      args: z.strictObject({
        ...source,
        output: text.describe('New JSON or YAML file'),
        dryRun,
        world: text.describe('World file or ID to open in a new canvas').optional(),
        viewport: name.describe('First viewport ID, defaults to view').optional(),
        scope: name.describe('Selection scope, defaults to scene').optional(),
      }),
      result: report,
      async run(call, args) {
        if (args.world) {
          if (args.file || args.stdin || args.inputFormat)
            reject('input.conflict', ['arguments', 'world'], '월드와 배치 템플릿 중 하나만 지정하세요.')
          const id = call.command.resource.id
          if (!id) reject('identifier.required', ['resource', 'id'], '새 작업 공간의 ID가 필요합니다.')
          const view = args.viewport ?? 'view'
          const next = defineWorkspace({
            version: 1,
            id,
            documents: { world: worldPath({ world: args.world }) },
            objects: [
              { kind: 'viewport', id: view, document: 'world', selectionScope: args.scope ?? 'scene' },
            ],
            layout: {
              kind: 'canvas',
              children: [{ position: [0, 0], size: [960, 640], content: { ref: view } }],
            },
          })
          return save(call, args.output, next, !args.dryRun)
        }
        if (args.viewport || args.scope)
          reject('input.required', ['arguments', 'world'], '새 뷰포트에는 시작할 월드가 필요합니다.')
        const next = defineWorkspace(await readDocument(call.env, args))
        if (call.command.resource.id) next.id = call.command.resource.id
        return save(call, args.output, next, !args.dryRun)
      },
    }),
    ...(['plan', 'apply'] as const).map((verb) =>
      operation({
        ...(verb === 'plan' ? preview : write),
        revision: true,
        verb,
        summary:
          verb === 'plan'
            ? 'Plan a batch of workspace-only edits'
            : 'Commit an edit or its undo declaration',
        args: z.strictObject({ ...source, ...(verb === 'plan' ? { passThrough } : { dryRun }) }),
        result: verb === 'plan' ? z.union([report, workspaceEditSchema]) : report,
        run: async (call, args) => stage(call, defineWorkspaceEdit(await readDocument(call.env, args))),
      }),
    ),
  ],
}

const inspectorTarget = text.describe('Fixed feature/<id> or selection/<scope>')
function target(value: string) {
  const [kind, key, ...extra] = value.split('/')
  if (!extra.length) {
    if (kind === 'feature') return { kind, id: parse(featureId, key, ['arguments', 'target']) } as const
    if (kind === 'selection') return { kind, scope: parse(name, key, ['arguments', 'target']) } as const
  }
  return reject(
    'workspace.target',
    ['arguments', 'target'],
    'feature/id 또는 selection/scope로 지정하세요.',
  )
}
const coordinates = { x: z.number(), y: z.number() }
const dimensions = { width: z.number().positive(), height: z.number().positive() }
function toolResource(kind: 'viewport' | 'inspector'): Resource {
  function edit(call: Call, action: WorkspaceChange) {
    return stage(
      call,
      {
        kind: 'workspace-edit',
        version: 1,
        workspace: call.command.arguments.file as string,
        changes: [action],
      },
      action.kind === 'add' ? undefined : kind,
    )
  }
  const options = { ...write, revision: true, id: 'required', result: report } as const
  const creation = {
    file,
    document: name.default('world'),
    ...coordinates,
    width: dimensions.width.default(kind === 'viewport' ? 960 : 360),
    height: dimensions.height.default(640),
    dryRun,
  }
  function add(call: Call, box: { x: number; y: number; width: number; height: number }, tool: Tool) {
    return edit(call, { kind: 'add', tool, position: [box.x, box.y], size: [box.width, box.height] })
  }
  return {
    kind,
    aliases: [kind + 's'],
    async identifiers({ env, file }) {
      if (!file) return []
      const doc = defineWorkspace(await readAuxiliary(env, file, 'file'))
      return doc.objects.filter((t) => t.kind === kind).map((t) => t.id)
    },
    identifier: name,
    summary: 'A ' + kind + ' tool in a workspace',
    operations: [
      operation({
        ...readFile,
        verb: 'inspect',
        id: 'required',
        summary: 'Resolve one tool from an explicit workspace',
        args: z.strictObject({ file, selection: text.optional() }),
        result: z.strictObject({ revision: identifier, tool: resolution }),
        async run({ command, env }, args) {
          const { revision, value } = await document(env, args.file, defineWorkspace)
          const index = value.objects.findIndex((t) => t.kind === kind && t.id === command.resource.id)
          if (index < 0) reject('workspace.tool', ['resource', 'id'], '지정한 도구가 없습니다.')
          const tools = await resolveTools(env, value, args.selection, true)
          return { revision, tool: tools[index] }
        },
      }),
      kind === 'viewport'
        ? operation({
            ...options,
            verb: 'create',
            summary: 'Add a viewport to the root canvas',
            args: z.strictObject({ ...creation, scope: name }),
            run: (call, args) =>
              add(call, args, {
                kind: 'viewport',
                id: call.command.resource.id!,
                document: args.document,
                selectionScope: args.scope,
              }),
          })
        : operation({
            ...options,
            verb: 'create',
            summary: 'Add a fixed or selection-bound inspector to the root canvas',
            args: z.strictObject({ ...creation, target: inspectorTarget }),
            run: (call, args) =>
              add(call, args, {
                kind: 'inspector',
                id: call.command.resource.id!,
                document: args.document,
                target: target(args.target),
              }),
          }),
      ...(kind === 'inspector'
        ? [
            operation({
              ...options,
              verb: 'target',
              summary: 'Change the inspector binding without changing the world',
              args: z.strictObject({ file, target: inspectorTarget, dryRun }),
              run: (call, args) =>
                edit(call, {
                  kind: 'target',
                  id: call.command.resource.id!,
                  target: target(args.target),
                }),
            }),
          ]
        : []),
      operation({
        ...options,
        verb: 'dock',
        summary: 'Move a tool beside another tool or into its tabs',
        args: z.strictObject({
          file,
          to: name,
          side,
          ratio: ratio.describe('Share occupied by the first child, default 0.5').optional(),
          dryRun,
        }),
        run: (call, args) =>
          edit(call, {
            kind: 'dock',
            id: call.command.resource.id!,
            to: args.to,
            side: args.side,
            ratio: args.ratio,
          }),
      }),
      operation({
        ...options,
        verb: 'float',
        summary: 'Move a nested tool to a new tile on the root canvas',
        args: z.strictObject({ file, ...coordinates, ...dimensions, dryRun }),
        run: (call, args) =>
          edit(call, {
            kind: 'float',
            id: call.command.resource.id!,
            position: [args.x, args.y],
            size: [args.width, args.height],
          }),
      }),
      operation({
        ...options,
        verb: 'duplicate',
        summary: 'Create a tab with an independently addressable copy',
        args: z.strictObject({ file, as: name, dryRun }),
        run: (call, args) =>
          edit(call, { kind: 'duplicate', id: call.command.resource.id!, as: args.as }),
      }),
      ...(['close', 'activate'] as const).map((verb) =>
        operation({
          ...options,
          verb,
          summary:
            verb === 'close'
              ? 'Close one tool and collapse empty containers'
              : 'Select every tab that contains the tool',
          args: z.strictObject({ file, dryRun }),
          run: (call) => edit(call, { kind: verb, id: call.command.resource.id! }),
        }),
      ),
      operation({
        ...options,
        verb: 'place',
        summary: 'Move a direct canvas child, keeping the tool ID and target',
        args: z.strictObject({ file, ...coordinates, dryRun }),
        run: (call, { x, y }) =>
          edit(call, { kind: 'place', id: call.command.resource.id!, position: [x, y] }),
      }),
      operation({
        ...options,
        verb: 'resize',
        summary: 'Resize a direct canvas child',
        args: z.strictObject({
          file,
          ...dimensions,
          dryRun,
        }),
        run: (call, { width, height }) =>
          edit(call, { kind: 'resize', id: call.command.resource.id!, size: [width, height] }),
      }),
    ],
  }
}
export const workspaceResources: Resource[] = [
  workspace,
  toolResource('viewport'),
  toolResource('inspector'),
]
