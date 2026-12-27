import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { parse, stringify } from 'yaml'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import {
  changeWorkspace,
  defineWorkspace,
  workspaceResources,
  type Layout,
  type WorkspaceChange,
} from '../src/workspace.js'
import { cli, processRun, root } from './process.js'
import { pin } from './sessions.js'

const example = 'docs/features/spatial-editor/boreal.workspace.json'
const template = JSON.parse(readFileSync(root + example, 'utf8'))
const doc = defineWorkspace(template)
const edition = readFileSync(root + 'packages/cli/examples/boreal.workspace-edit.yaml', 'utf8')
const world = 'worlds/01-boreal.json'
const workspace = 'comparison.json'
async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'everlight-layout-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, 'worlds'))
  await copyFile(root + 'examples/studio/' + world, join(dir, world))
  await copyFile(root + example, join(dir, workspace))
  const flags = ['--workspace', '--project', dir]
  const call = (args: string[], status = 0, stdin?: string) => cli([...args, ...flags], status, stdin)
  const read = (path: string) => readFile(join(dir, path), 'utf8')
  return { dir, call, flags, read }
}

test('the workspace, schemas, operations and help are opt-in and removable together', () => {
  const registry = createRegistry()
  const enable = workspaceResources.map((r) => registry.register(r))
  assert.ok(registry.schemas().has('workspace'))
  assert.throws(
    () => registry.register({ ...workspaceResources[0], kind: 'other', aliases: [] }),
    /Schema name collision/,
  )
  for (const remove of enable) remove()
  assert.ok(!registry.schemas().has('workspace'))
  assert.throws(() => registry.resource('workspace'))
  assert.equal(cli(['inspect', 'workspace', '-f', example], 1).error.code, 'resource.unknown')
  assert.equal(cli(['get', 'schema', 'workspace'], 1).error.code, 'schema.unknown')
  assert.equal(cli(['get', 'schema', 'workspace', '--workspace']).value.properties.id.type, 'string')
  const help = processRun(['place', 'viewport', '--workspace', '--help'])
  assert.equal(help.status, 0)
  assert.match(help.stdout, /--x/)
  assert.doesNotMatch(processRun(['--help']).stdout, /place viewport/)
})
test('equivalent TS, JSON and YAML preserve stable tool identities and resolve selection independently', async (t) => {
  const { call, dir, flags, read } = await fixture(t)
  assert.deepEqual(
    call(['validate', 'workspace', '-f', workspace]).value,
    call(['validate', 'workspace', '--stdin'], 0, stringify(template)).value,
  )
  const params = ['inspect', 'workspace', doc.id, '-f', workspace, '--selection', 'scene=west-guard']
  const result = call([...params, '--request-id', 'ws'])
  assert.deepEqual(result.value.workspace, doc)
  assert.deepEqual(
    result.value.tools.map((item: { id: string; target: string }) => [item.id, item.target]),
    [
      ['view', undefined],
      ['pinned', 'east-guard'],
      ['following', 'west-guard'],
    ],
  )
  const registry = createRegistry(...workspaceResources)
  const { command } = parseArgv([...params, ...flags], registry, 'ws')
  assert.deepEqual(await execute(command, localEnvironment(dir), registry), result)
  const source = await read(world)
  const saved = call(['create', 'workspace', 'second', '-f', workspace, '--output', 'second.yaml']).value
  assert.equal(saved.after.id, 'second')
  assert.deepEqual(parse(await read('second.yaml')), { ...doc, id: 'second' })
  assert.equal(
    call(['create', 'workspace', '-f', workspace, '--output', 'second.yaml'], 1).error.code,
    'revision.conflict',
  )
  const raw = processRun([
    'export',
    'workspace',
    '-f',
    'second.yaml',
    '--pass-through',
    '--format=yaml',
    ...flags,
  ])
  assert.equal(raw.status, 0)
  assert.deepEqual(parse(raw.stdout), saved.after)
  assert.equal(await read(world), source)
})
test('plan and commit a batch, reopen it, undo and redo it with no edits to the referenced world', async (t) => {
  const { call, flags, read } = await fixture(t)
  const before = await read(workspace),
    game = await read(world)
  const plan = call(['plan', 'workspace', '--stdin'], 0, edition).value
  assert.equal(plan.applied, false)
  assert.deepEqual(
    call(['apply', 'workspace', '--stdin', '--dry-run', '--read-only'], 0, edition).value,
    plan,
  )
  const prepared = processRun(['plan', 'workspace', '--stdin', '--pass-through', ...flags], edition)
  assert.equal(prepared.status, 0)
  assert.equal(JSON.parse(prepared.stdout).expectedRevision, plan.baseRevision)
  assert.equal(await read(workspace), before)
  const applied = call(['apply', 'workspace', '--stdin'], 0, prepared.stdout).value
  assert.deepEqual(applied, { ...plan, applied: true })
  assert.equal(
    call(['apply', 'workspace', '--stdin'], 1, prepared.stdout).error.code,
    'revision.conflict',
  )
  const reopened = call(['inspect', 'workspace', '-f', workspace]).value
  assert.deepEqual(reopened.workspace, applied.after)
  assert.equal(reopened.revision, plan.nextRevision)
  assert.deepEqual(reopened.workspace.layout.children[0], {
    content: { ref: 'view' },
    position: [-64, 32],
    size: [1024, 720],
  })
  assert.equal(reopened.workspace.layout.children[1].content.children[0].active, 1)
  assert.deepEqual(
    reopened.tools.map((tool: { target?: string }) => tool.target),
    [undefined, 'east-guard', undefined, 'west-guard'],
  )
  const undo = call(['apply', 'workspace', '--stdin'], 0, JSON.stringify(applied.undo)).value
  assert.deepEqual(undo.after, doc)
  const redo = call(['apply', 'workspace', '--stdin'], 0, JSON.stringify(undo.undo)).value
  assert.deepEqual(redo.after, applied.after)
  assert.equal(await read(world), game)
})
test('layout-only permissions cannot edit a game or silently move the parent of a nested inspector', async (t) => {
  const { call, flags, read, dir } = await fixture(t)
  const original = await read(world)
  const inspect = call(['inspect', 'workspace', '-f', workspace]).value
  const registry = createRegistry(...workspaceResources)
  const env = localEnvironment(dir, { permissions: ['read', 'filesystem', 'workspace'] })
  const invoke = (args: string[]) =>
    execute(parseArgv([...args, ...flags], registry, 'restricted').command, env, registry)
  const attack = await invoke([
    'set',
    'feature',
    'east-guard',
    'height',
    '510m',
    '-f',
    world,
    ...pin(env.documents!.revision(original)),
  ])
  assert.ok(!attack.ok)
  assert.equal(attack.error.code, 'permission.denied')
  const move = [
    'place',
    'viewport',
    'view',
    '--x',
    '-10',
    '--y',
    '5',
    '-f',
    workspace,
    ...pin(inspect.revision),
  ]
  assert.equal(call([...move, '--read-only'], 1).error.code, 'permission.denied')
  const nested = [
    'resize',
    'inspector',
    'pinned',
    '--width',
    '100',
    '--height',
    '90',
    '-f',
    workspace,
    ...pin(inspect.revision),
  ]
  assert.equal(call(nested, 1).error.code, 'workspace.canvas')
  assert.equal(
    call(['create', 'workspace', '-f', workspace, '--output', world], 1).error.code,
    'revision.conflict',
  )
  assert.ok((await invoke(move)).ok)
  assert.deepEqual(
    call(['inspect', 'workspace', '-f', workspace]).value.workspace.layout.children[0].position,
    [-10, 5],
  )
  assert.equal(await read(world), original)
})
test('broken tool targets are visible and never retargeted, malformed composition stays isolated', async (t) => {
  const { call, read, dir } = await fixture(t)
  const worldBefore = await read(world)
  const missing = structuredClone(template)
  missing.objects[1].target.id = 'lost'
  await writeFile(join(dir, workspace), JSON.stringify(missing))
  const pinned = call(['inspect', 'workspace', '-f', workspace, '--selection', 'scene=west-guard']).value
    .tools[1]
  assert.equal(pinned.status, 'missing')
  assert.equal(pinned.target, 'lost')
  assert.equal(pinned.feature, undefined)
  assert.equal(call(['validate', 'workspace', '-f', workspace], 1).error.code, 'workspace.target')
  const original = await read(workspace)
  const manifest = parse(edition)
  manifest.changes.push({ kind: 'duplicate', id: 'view', as: 'west' })
  assert.equal(
    call(
      ['apply', 'workspace', '--stdin', ...pin(localEnvironment(dir).documents!.revision(original))],
      1,
      JSON.stringify(manifest),
    ).error.code,
    'workspace.duplicate',
  )
  assert.equal(await read(workspace), original)
  assert.equal(await read(world), worldBefore)
})
test('recursive layouts reject cycles, duplicate tools, invalid scopes, sizes and tabs, and preserve the source', () => {
  const broken = [
    (data: typeof template) => data.objects.push(data.objects[0]),
    (data: typeof template) => (data.objects[2].target.scope = 'missing'),
    (data: typeof template) => (data.objects[0].document = 'other'),
    (data: typeof template) => (data.layout.children[0].size[0] = 0),
    (data: typeof template) => (data.layout.children[1].content.ratio = 1),
    (data: typeof template) => (data.layout.children[1].content.children[1].ref = 'pinned'),
    (data: typeof template) => (data.layout.children[1].content.children[1].ref = 'missing'),
    (data: typeof template) => data.layout.children[1].content.children.pop(),
    (data: typeof template) => (data.layout.children[0].content = data.layout),
    (data: typeof template) =>
      (data.layout.children[0].content = { kind: 'tabs', active: 1, children: [{ ref: 'view' }] }),
  ]
  for (const mutate of broken) {
    const input = structuredClone(template)
    mutate(input)
    assert.throws(() => defineWorkspace(input))
  }
  const tabs: Layout = {
    kind: 'tabs',
    active: 1,
    children: [
      { ref: 'pinned' },
      {
        kind: 'split',
        axis: 'horizontal',
        ratio: 0.4,
        children: [{ ref: 'view' }, { ref: 'following' }],
      },
    ],
  }
  const moved = changeWorkspace(doc, [{ kind: 'layout', layout: tabs }])
  assert.deepEqual(moved.objects, doc.objects)
  assert.deepEqual(changeWorkspace(moved, [{ kind: 'layout', layout: doc.layout }]), doc)
  const twice: WorkspaceChange[] = [
    { kind: 'duplicate', id: 'pinned', as: 'copy' },
    { kind: 'close', id: 'copy' },
  ]
  assert.deepEqual(changeWorkspace(doc, twice), doc)
  assert.throws(() => changeWorkspace(doc, [{ kind: 'close', id: 'view' }]))
  assert.deepEqual(doc, template)
})

test('a world and CLI-only tools reproduce the reference Boreal workspace exactly', async (t) => {
  const { call, dir, read } = await fixture(t)
  const path = 'fresh.yaml',
    file = ['-f', path]
  const before = await read(world)
  const create = ['create', 'workspace', 'boreal-comparison', '--world', '01-boreal', '--output', path]
  const planned = call([...create, '--dry-run', '--read-only']).value
  await assert.rejects(read(path), { code: 'ENOENT' })
  const first = call(create).value
  assert.deepEqual(first, { ...planned, applied: true })
  assert.deepEqual(
    first.after.layout.children[0],
    'kind' in doc.layout && doc.layout.kind === 'canvas' && doc.layout.children[0],
  )
  const add = [
    'create',
    'inspector',
    'pinned',
    '--target',
    'feature/east-guard',
    '--x',
    '984',
    '--y',
    '0',
    ...file,
  ]
  assert.equal(call(add, 1).error.code, 'revision.required')
  const next = call([...add, ...pin(first.nextRevision)]).value
  const both = call([
    'create',
    'inspector',
    'following',
    '--target',
    'selection/scene',
    '--x',
    '1368',
    '--y',
    '0',
    ...file,
    ...pin(next.nextRevision),
  ]).value
  const dock = [
    'dock',
    'inspector',
    'following',
    '--to',
    'pinned',
    '--side',
    'bottom',
    ...file,
    ...pin(both.nextRevision),
  ]
  const plan = call([...dock, '--dry-run']).value
  assert.deepEqual(plan.after, doc)
  const saved = call(dock).value
  assert.deepEqual(saved, { ...plan, applied: true })
  assert.deepEqual(defineWorkspace(parse(await read(path))), doc)
  const inspected = call(['inspect', 'ws', ...file, '--selection', 'scene=west-guard']).value
  assert.deepEqual(inspected.workspace, doc)
  assert.deepEqual(
    inspected.tools.map((x: { target?: string }) => x.target),
    [undefined, 'east-guard', 'west-guard'],
  )
  assert.deepEqual(call(['inspect', 'inspector', 'pinned', ...file]).value.tool, inspected.tools[1])
  const options = processRun([
    'complete',
    '--workspace',
    '--project',
    dir,
    '--',
    'dock',
    'inspector',
    ...file,
    'p',
  ])
  assert.equal(options.stdout.trim(), 'pinned')
  const undo = call(['apply', 'workspace', '--stdin'], 0, JSON.stringify(saved.undo)).value
  assert.deepEqual(undo.after, both.after)
  const redo = call(['apply', 'workspace', '--stdin'], 0, JSON.stringify(undo.undo)).value
  assert.deepEqual(redo.after, doc)
  assert.equal(await read(world), before)
})
test('tool-specific commands preserve sibling identities, active tabs and version guards', async (t) => {
  const { call, read } = await fixture(t)
  const original = await read(world)
  const file = ['-f', workspace]
  let revision = call(['inspect', 'workspace', ...file]).value.revision
  function edit(...args: string[]) {
    const result = call([...args, ...file, ...pin(revision)]).value
    revision = result.nextRevision
    return result.after
  }
  const panel = edit('create', 'viewport', 'overview', '--scope', 'nearby', '--x', '-1350', '--y', '30')
  assert.equal(panel.objects[3].document, 'world')
  edit('duplicate', 'inspector', 'pinned', '--as', 'other')
  const changed = edit('target', 'inspector', 'other', '--target', 'feature/west-guard')
  assert.equal(changed.objects.find((x: { id: string }) => x.id === 'pinned').target.id, 'east-guard')
  assert.equal(changed.objects.at(-1).target.id, 'west-guard')
  const floated = edit(
    'float',
    'inspector',
    'other',
    '--x',
    '25',
    '--y',
    '16',
    '--width',
    '320',
    '--height',
    '480',
  )
  assert.deepEqual(floated.layout.children.at(-1), {
    position: [25, 16],
    size: [320, 480],
    content: { ref: 'other' },
  })
  const tabs = edit('dock', 'viewport', 'overview', '--to', 'view', '--side', 'tab')
  assert.equal(tabs.layout.children[0].content.active, 1)
  const focused = edit('activate', 'viewport', 'view')
  assert.equal(focused.layout.children[0].content.active, 0)
  edit('close', 'viewport', 'overview')
  assert.deepEqual(edit('close', 'inspector', 'other'), doc)
  assert.equal(await read(world), original)
  const content = await read(workspace)
  for (const [args, code] of [
    [['close', 'viewport', 'view'], 'workspace.scope'],
    [['dock', 'inspector', 'following', '--to', 'following', '--side', 'right'], 'workspace.dock'],
    [['dock', 'viewport', 'view', '--to', 'missing', '--side', 'top'], 'workspace.dock'],
    [
      ['dock', 'viewport', 'view', '--to', 'pinned', '--side', 'tab', '--ratio', '0.2'],
      'workspace.ratio',
    ],
    [
      ['create', 'inspector', 'view', '--target', 'feature/east-guard', '--x', '0', '--y', '0'],
      'workspace.duplicate',
    ],
    [['target', 'inspector', 'pinned', '--target', 'feature/missing'], 'workspace.target'],
    [['target', 'inspector', 'pinned', '--target', 'selection/missing'], 'workspace.scope'],
  ] as const) {
    assert.equal(call([...args, ...file, ...pin(revision)], 1).error.code, code)
    assert.equal(await read(workspace), content)
    assert.equal(await read(world), original)
  }
})

test('the last close and the first add negotiate a lossless blank workspace without a dummy tool', () => {
  const one = defineWorkspace({
    ...template,
    objects: [doc.objects[0]],
    layout: { ref: 'view' },
  })
  const empty = changeWorkspace(one, [{ kind: 'close', id: 'view' }])
  assert.deepEqual(empty, {
    ...one,
    version: 2,
    objects: [],
    layout: { kind: 'canvas', children: [] },
  })
  assert.deepEqual(defineWorkspace(parse(stringify(empty))), empty)
  assert.throws(() => defineWorkspace({ ...empty, version: 1 }))
  const restored = changeWorkspace(empty, [
    { kind: 'replace', layout: one.layout, objects: one.objects },
  ])
  assert.deepEqual(restored, one)
  const populated = changeWorkspace(empty, [
    { kind: 'add', tool: one.objects[0], position: [8, -12], size: [480, 320] },
  ])
  assert.equal(populated.version, 1)
  assert.deepEqual(populated.objects, one.objects)
  assert.deepEqual(changeWorkspace(populated, [{ kind: 'close', id: 'view' }]), empty)
})

test('raw v2 edits retain empty siblings and the tab groups they identify', () => {
  const blank = () => ({ kind: 'canvas', children: [] })
  const mixed = defineWorkspace({
    ...template,
    version: 2,
    objects: [doc.objects[0]],
    layout: {
      kind: 'split',
      axis: 'horizontal',
      ratio: 0.5,
      children: [
        { kind: 'tabs', active: 1, children: [blank(), { ref: 'view' }] },
        { kind: 'tabs', active: 0, children: [blank()] },
      ],
    },
  })
  const emptied = changeWorkspace(mixed, [{ kind: 'close', id: 'view' }])
  assert.deepEqual(emptied.layout, {
    ...mixed.layout,
    children: [
      { kind: 'tabs', active: 1, children: [blank(), blank()] },
      { kind: 'tabs', active: 0, children: [blank()] },
    ],
  })
  assert.equal(emptied.objects.length, 0)
  assert.throws(() =>
    changeWorkspace(mixed, [{ kind: 'float', id: 'view', position: [0, 0], size: [800, 450] }]),
  )
})
