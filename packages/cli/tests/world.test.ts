import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { promisify } from 'node:util'
import { parse, stringify } from 'yaml'
import { generate, parseWorld, serializeWorld } from '../../../src/engine/index.js'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { cli, entry, processRun, root } from './process.js'

const source = 'examples/studio/worlds/01-boreal.json'
const file = 'boreal.json'
const target = ['feature', 'east-guard', 'height', '510m']
async function example(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'everlight-boreal-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, file)
  const original = await readFile(root + source, 'utf8')
  await copyFile(root + source, path)
  return { dir, path, original, project: ['--project', dir], flags: ['--project', dir, '--file', file] }
}
test('plan, diff, dry run and a single versioned commit affect only the east spire', async (t) => {
  const { dir, path, original, flags } = await example(t)
  const before = await stat(path)
  const plan = cli(['plan', ...target, ...flags]).value
  assert.deepEqual(plan.changes, [
    {
      id: 'east-guard',
      property: 'height',
      before: 470,
      after: 510,
      unit: 'm',
      path: ['architecture', 'features', 2, 'height'],
    },
  ])
  assert.deepEqual(plan.recompile, ['sections'])
  assert.equal(plan.applied, false)
  assert.deepEqual(cli(['diff', ...target, ...flags]).value, plan)
  assert.deepEqual(cli(['set', ...target, ...flags, '--dry-run', '--read-only']).value, plan)
  assert.equal(await readFile(path, 'utf8'), original)
  assert.equal((await stat(path)).ino, before.ino)
  const args = ['apply', ...target, ...flags, '--expected-revision', plan.baseRevision]
  assert.deepEqual(cli(args).value, { ...plan, applied: true })
  const saved = await readFile(path, 'utf8')
  assert.equal((await stat(path)).mode, before.mode)
  assert.equal(cli(['inspect', 'feature', 'east-guard', ...flags]).value.revision, plan.nextRevision)
  assert.equal(cli(['inspect', 'feature', 'west-guard', ...flags]).value.spec.height, 470)
  assert.equal(cli(args, 1).error.code, 'revision.conflict')
  assert.equal(await readFile(path, 'utf8'), saved)
  assert.deepEqual(await readdir(dir), [file])
  // Use the same parse/serialize boundary as Studio, also compare actual generated geometry.
  const expected = parseWorld(original)
  const east = expected.architecture.features.find((f) => f.id === 'east-guard')
  assert.ok(east?.kind === 'spire')
  east.height = 510
  assert.equal(saved, serializeWorld(parseWorld(JSON.stringify(expected))))
  assert.deepEqual(JSON.parse(saved), expected)
  const make = (content: string) => {
    const w = parseWorld(content)
    return generate(w.architecture.features, w.seed)
  }
  const a = make(original),
    b = make(saved)
  assert.notDeepEqual(
    a.filter((s) => s.generator === 'east-guard'),
    b.filter((s) => s.generator === 'east-guard'),
  )
  assert.deepEqual(
    a.filter((s) => s.generator !== 'east-guard'),
    b.filter((s) => s.generator !== 'east-guard'),
  )
  assert.equal(await readFile(root + source, 'utf8'), original)
})
test('invalid units, range, ID, input, version, busy state, write permission and symlinks preserve the original', async (t) => {
  const { dir, path, original, flags, project } = await example(t)
  const revision = localEnvironment(dir).documents!.revision(original)
  const pin = ['--expected-revision', revision]
  for (const [args, code] of [
    [['set', ...target, ...flags], 'revision.required'],
    [['set', ...target, ...flags, ...pin, '--read-only'], 'permission.denied'],
    [['set', ...target, ...flags, ...pin, '--session', 'other'], 'context.session'],
    [['set', ...target, ...flags, '--expected-revision', 'stale'], 'revision.conflict'],
    [['set', ...target.slice(0, 3), '2s', ...flags, ...pin], 'unit.invalid'],
    [['set', 'feature', 'corona', 'yaw', '1e-999deg', ...flags, ...pin], 'unit.invalid'],
    [['set', 'feature', 'corona', 'yaw', '1e999deg', ...flags, ...pin], 'unit.invalid'],
    [['set', ...target.slice(0, 3), '510', ...flags, ...pin], 'unit.invalid'],
    [['set', ...target.slice(0, 3), '50001m', ...flags, ...pin], 'schema.invalid'],
    [['set', 'feature', 'east-guard', 'radius', '213m', ...flags, ...pin], 'property.invalid'],
    [['set', 'feature', 'ghost', 'height', '1m', ...flags, ...pin], 'feature.missing'],
  ] as const) {
    assert.equal(cli([...args], 1).error.code, code)
    assert.equal(await readFile(path, 'utf8'), original)
  }
  const link = 'other.json'
  await symlink(path, join(dir, link))
  assert.equal(cli(['set', ...target, ...project, '-f', link, ...pin], 1).error.code, 'file.link')
  const lock = '.' + file + '.everlight.lock'
  await writeFile(join(dir, lock), 'other CLI')
  assert.equal(cli(['set', ...target, ...flags, ...pin], 1).error.code, 'revision.busy')
  assert.equal(await readFile(join(dir, lock), 'utf8'), 'other CLI')
  assert.equal(await readFile(path, 'utf8'), original)
})

test('plan -f pins the input document and atomic apply refuses truncated or conflicting batches', async (t) => {
  const { path, dir, project, original } = await example(t)
  const manifest = await readFile(root + 'packages/cli/examples/boreal.edit.yaml', 'utf8')
  await writeFile(join(dir, 'changes.yaml'), manifest)
  const planned = processRun(['plan', '-f', 'changes.yaml', ...project, '--pass-through'])
  assert.equal(planned.status, 0, planned.stderr)
  const input = JSON.parse(planned.stdout)
  assert.equal(input.expectedRevision, localEnvironment(dir).documents!.revision(original))
  const apply = ['apply', ...project, '--stdin']
  const preview = cli([...apply, '--dry-run'], 0, planned.stdout)
  assert.equal(preview.value.applied, false)
  assert.equal(cli(apply, 1, planned.stdout.slice(0, -3)).error.code, 'input.syntax')
  for (const [change, code] of [
    [{ id: 'west-guard', property: 'height', value: '-2m' }, 'schema.invalid'],
    [input.changes[0], 'change.duplicate'],
  ] as const) {
    const spec = { ...input, changes: [...input.changes, change] }
    assert.equal(cli(apply, 1, JSON.stringify(spec)).error.code, code)
  }
  assert.equal(await readFile(path, 'utf8'), original)
  const result = cli(apply, 0, planned.stdout)
  assert.equal(result.value.applied, true)
  assert.equal(cli(apply, 1, planned.stdout).error.code, 'revision.conflict')
  const next = parseWorld(await readFile(path, 'utf8'))
  assert.deepEqual(
    next.architecture.features.filter((f) => f.kind === 'spire').map((f) => f.height),
    [510, 470],
  )
})

test('a concurrent change after preparation is caught immediately before commit', async (t) => {
  const { path, original, dir, flags } = await example(t)
  const env = localEnvironment(dir)
  const registry = createRegistry()
  const expected = env.documents!.revision(original)
  const { command } = parseArgv(
    ['set', ...target, ...flags, '--expected-revision', expected],
    registry,
    'test-commit',
  )
  const changed = original + '\n'
  const response = await execute(
    command,
    {
      ...env,
      documents: {
        ...env.documents!,
        async commit(...args) {
          await writeFile(path, changed)
          await env.documents!.commit(...args)
        },
      },
    },
    registry,
  )
  assert.ok(!response.ok)
  assert.equal(response.error.code, 'revision.conflict')
  assert.equal(await readFile(path, 'utf8'), changed)
  assert.deepEqual(await readdir(dir), [file])
})
test('two processes on the same revision cannot both publish', async (t) => {
  const { dir, original, path, flags } = await example(t)
  const base = localEnvironment(dir).documents!.revision(original)
  const attempt = async (value: string) => {
    const args = [
      ...entry,
      'set',
      ...target.slice(0, -1),
      value,
      ...flags,
      '--expected-revision',
      base,
      '--json',
    ]
    const result = await promisify(execFile)(process.execPath, args, {
      cwd: root,
      timeout: 15000,
    }).catch((error: { code: number; stdout: string; stderr: string }) => {
      assert.equal(error.code, 1)
      return error
    })
    assert.equal(result.stderr, '')
    return JSON.parse(result.stdout)
  }
  const results = await Promise.all([attempt('500m'), attempt('510m')])
  assert.equal(results.filter((r) => r.ok).length, 1)
  assert.ok(['revision.busy', 'revision.conflict'].includes(results.find((r) => !r.ok).error.code))
  const saved = await readFile(path, 'utf8')
  assert.equal(
    localEnvironment(dir).documents!.revision(saved),
    results.find((r) => r.ok).value.nextRevision,
  )
  assert.deepEqual(await readdir(dir), [file])
})
test('a YAML world supports multiple edits in one batch, including a no-op', async (t) => {
  const { dir, project, original } = await example(t)
  const yaml = stringify(parseWorld(original), { aliasDuplicateObjects: false })
  await writeFile(join(dir, 'boreal.yaml'), yaml)
  const input = {
    version: 1,
    kind: 'world-edit',
    world: 'boreal.yaml',
    expectedRevision: localEnvironment(dir).documents!.revision(yaml),
    changes: [
      { id: 'east-guard', property: 'height', value: '510m' },
      { id: 'corona', property: 'yaw', value: '-10deg' },
      { id: 'causeway', property: 'spans', value: '42' },
    ],
  }
  const result = cli(['apply', 'world-edit', '--stdin', ...project], 0, JSON.stringify(input))
  assert.equal(result.value.changes.length, 2)
  assert.equal(result.value.undo.changes.length, 2)
  const saved = parse(await readFile(join(dir, 'boreal.yaml'), 'utf8'))
  assert.equal(saved.architecture.features[1].yaw, -10)
  assert.equal(saved.architecture.features[2].height, 510)
  const next = cli(
    ['apply', '--stdin', ...project],
    0,
    JSON.stringify({ ...input, expectedRevision: result.value.nextRevision }),
  )
  assert.equal(next.value.applied, false)
  assert.equal(next.value.nextRevision, result.value.nextRevision)
  const restored = cli(['apply', '--stdin', ...project], 0, JSON.stringify(result.value.undo))
  assert.equal(restored.value.applied, true)
  assert.deepEqual(parse(await readFile(join(dir, 'boreal.yaml'), 'utf8')), parse(yaml))
})
function declaration(args: string[], input?: string) {
  const result = processRun([...args, '--pass-through'], input)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, '')
  return JSON.parse(result.stdout)
}
test('independent world plans compose into one checked edit and version-pinned undo and redo', async (t) => {
  const { dir, path, flags, project, original } = await example(t)
  const plan = (args: string[]) => declaration(['plan', 'feature', ...args, ...flags])
  const east = plan(['east-guard', 'height', '510m'])
  const halo = plan(['corona', 'yaw', '-21deg'])
  const west = plan(['west-guard', 'height', '480m'])
  for (const [name, op] of [
    ['halo.json', halo],
    ['west.json', west],
  ])
    await writeFile(join(dir, name), JSON.stringify(op))
  const combine = (left: unknown, right: string) =>
    declaration(
      ['compose', 'world-edit', '--stdin', '--with', right, '--read-only', ...project],
      JSON.stringify(left),
    )
  const batch = combine(combine(east, 'halo.json'), 'west.json')
  const fromRight = cli(
    ['compose', 'world-edit', ...project, '-f', 'halo.json', '--with', '-'],
    0,
    JSON.stringify({ ...east, expectedRevision: undefined }),
  ).value
  assert.deepEqual(fromRight, { ...halo, changes: [...halo.changes, ...east.changes] })
  assert.deepEqual(batch, { ...east, changes: [...east.changes, ...halo.changes, ...west.changes] })
  const apply = (spec: unknown, status = 0, ...args: string[]) =>
    cli(['apply', '--stdin', ...project, ...args], status, JSON.stringify(spec))
  const preview = apply(batch, 0, '--dry-run', '--read-only').value
  assert.deepEqual(
    preview.changes.map((item: { id: string }) => item.id),
    ['east-guard', 'corona', 'west-guard'],
  )
  assert.equal(preview.undo.expectedRevision, preview.nextRevision)
  assert.equal(apply(preview.undo, 1).error.code, 'revision.conflict')
  assert.equal(await readFile(path, 'utf8'), original)
  const updated = apply(batch).value
  const changed = await readFile(path, 'utf8')
  assert.deepEqual(updated, { ...preview, applied: true })
  const restored = apply(updated.undo).value
  assert.deepEqual(parseWorld(await readFile(path, 'utf8')), parseWorld(original))
  assert.equal(apply(updated.undo, 1).error.code, 'revision.conflict')
  assert.equal(apply(restored.undo).value.applied, true)
  assert.equal(await readFile(path, 'utf8'), changed)
  const other = cli([
    'set',
    'feature',
    'west-guard',
    'height',
    '490m',
    ...flags,
    '--expected-revision',
    updated.nextRevision,
  ]).value
  assert.notEqual(other.nextRevision, updated.nextRevision)
  const external = await readFile(path, 'utf8')
  assert.equal(apply(updated.undo, 1).error.code, 'revision.conflict')
  assert.equal(await readFile(path, 'utf8'), external)
})
test('composition refuses incompatible targets and versions, duplicate assignments and oversized batches', async (t) => {
  const { dir, path, flags, project, original } = await example(t)
  const op = declaration(['plan', ...target, ...flags])
  const entry = { id: 'west-guard', property: 'height', value: '490m' }
  const args = ['compose', 'world-edit', '--stdin', '--with', 'right.json', ...project]
  for (const [right, code] of [
    [{ ...op, world: 'second.json', changes: [entry] }, 'world.mismatch'],
    [{ ...op, expectedRevision: 'stale', changes: [entry] }, 'revision.conflict'],
    [op, 'change.duplicate'],
    [{ ...op, changes: [{ ...entry, value: '510s' }] }, 'unit.invalid'],
    [{ ...op, changes: Array(256).fill(entry) }, 'schema.invalid'],
  ]) {
    await writeFile(join(dir, 'right.json'), JSON.stringify(right))
    assert.equal(cli(args, 1, JSON.stringify(op)).error.code, code)
  }
  assert.equal(
    cli(['compose', 'world-edit', '--stdin', '--with', '-', ...project], 1, JSON.stringify(op)).error
      .code,
    'input.conflict',
  )
  assert.equal(await readFile(path, 'utf8'), original)
})
test('undo reproduces a small non-zero angle and never publishes a no-op', async (t) => {
  const { flags, path, original, project } = await example(t)
  const base = parseWorld(original)
  const spire = base.architecture.features.find((item) => item.id === 'east-guard')
  assert.ok(spire?.kind === 'spire')
  spire.yaw = 1e-7
  await writeFile(path, serializeWorld(base))
  const args = ['feature', 'east-guard', 'yaw', '1deg', ...flags]
  const plan = cli(['plan', ...args]).value
  const change = cli(['set', ...args, '--expected-revision', plan.baseRevision]).value
  assert.equal(change.undo.changes[0].value, '1e-7deg')
  const noop = cli(['set', ...args, '--expected-revision', change.nextRevision]).value
  assert.equal(noop.applied, false)
  assert.ok(!('undo' in noop))
  assert.equal(
    cli(['apply', '--stdin', ...project], 0, JSON.stringify(change.undo)).value.nextRevision,
    plan.baseRevision,
  )
  assert.equal(await readFile(path, 'utf8'), serializeWorld(base))
})
test('headless world evaluation and IR agree with the inspector', () => {
  for (const [verb, options, reference] of [
    ['simulate', ['--at', '4s', '--trace'], ['--at=4s', '--trace']],
    ['compile', [], ['--ir']],
  ] as const) {
    const original = processRun([source, ...reference], '', [
      '--import',
      'tsx',
      'scripts/inspect-game.ts',
    ])
    assert.equal(original.status, 0, original.stderr || original.stdout)
    const expected = JSON.parse(original.stdout)
    delete expected.ok
    assert.deepEqual(cli([verb, 'world', '-f', source, ...options]).value, expected)
  }
})
