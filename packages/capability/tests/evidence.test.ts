import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkStatus } from '../src/check.js'
import { executionDifference, prepare, specifications, summarize } from '../src/evidence.js'
import { exampleDescribe } from '../src/example-query.js'
import { compileIndex } from '../src/compile.js'
import { hashContent } from '../src/hash.js'
import { currentSchema } from '../src/schema.js'
import { workspace } from './fixture.js'

const project = 'examples/tsconfig.json'
const manifest = 'scripts/api-example-cases.json'
const cells = ['rock', 'leaf'].map((example) => ({
  example,
  entry: 'examples/' + example + '.scene.ts',
  adapter: 'examples/checks.ts',
  project,
  config: [],
  profiles: ['probe'],
  checks: [['default', 'plan', 'composition', { seed: 5 }, ['compiled']]],
}))
const cases = { profiles: { probe: { language: 'wgsl' } }, cases: cells }
const original: Record<string, string> = {
  'src/index.ts': 'export function plant() {return 1}',
  'package-lock.json': '{}',
  'examples/catalog.json': JSON.stringify({
    version: 1,
    projects: [{ project, entries: cells.map((c) => ({ file: c.entry.slice(9) })) }],
  }),
  [project]: '{"compilerOptions":{"types":[]},"include":["*.ts"]}',
  [manifest]: JSON.stringify(cases),
  'examples/rock.scene.ts':
    "import raw from './rock.wgsl?raw';import {plant} from '../src/index';export default [plant(),raw]",
  'examples/rock.wgsl': 'shader',
  'examples/leaf.scene.ts': 'export default 1',
  'examples/checks.ts': 'export const version=1',
  'scripts/check-api-examples.mjs': '',
  'packages/capability/src/evidence.ts': '',
  'packages/capability/src/check.ts': '',
  ...Object.fromEntries(
    ['typescript', 'esbuild', 'tsx', 'vite'].map((name) => [
      'node_modules/' + name + '/package.json',
      '{"version":"1"}',
    ]),
  ),
}
function observations(root: string, difference: string | null = null) {
  return prepare(root, specifications(root)).map(({ cell, inputs, expected }) => {
    assert.ok(inputs)
    return summarize({
      ...cell,
      inputs,
      expected,
      observed: { outcome: 'compiled', facts: [] },
      difference,
    })
  })
}
function report(rows: ReturnType<typeof observations>) {
  const body = { version: 1, checks: rows.map((r) => r.check) }
  return {
    'report.json': JSON.stringify({ ...body, digest: hashContent(body) }),
    ...Object.fromEntries(rows.map(({ bytes, check }) => [check.result.artifact.ref, bytes])),
  }
}

test('E2: a fresh run with different arguments, profile or expectations cannot match', () => {
  using space = workspace(original)
  const [spec] = prepare(space.root, specifications(space.root))
  assert.ok(spec.inputs)
  const run = {
    checkId: 'composition',
    input: { seed: 5 },
    profile: { language: 'wgsl' },
    expected: ['compiled'],
  }
  const { inputs } = spec
  function status(executed?: typeof run) {
    const { check } = summarize({
      ...spec.cell,
      inputs,
      expected: spec.expected,
      observed: { outcome: 'compiled', facts: [] },
      difference: executionDifference(spec, executed),
    })
    return checkStatus({ ...check, current: spec.current }).status
  }
  assert.equal(status(run), 'matched')
  assert.equal(status(), 'failed')
  assert.equal(status({ ...run, checkId: 'other' }), 'failed')
  assert.equal(status({ ...run, input: { seed: 42 } }), 'failed')
  assert.equal(status({ ...run, profile: { language: 'glsl' } }), 'failed')
  assert.equal(status({ ...run, expected: ['compiled', 'terrain.draw'] }), 'failed')
  const compared = { ...spec, input: { ...spec.input, baseline: hashContent({ seed: 2 }) } }
  assert.equal(executionDifference(compared, { ...run, baseline: { seed: 2 } }), null)
  assert.match(executionDifference(compared, { ...run, baseline: { seed: 9 } })!, /input/)
})

test('E2: inputs are recomputed, separately per shader, module, rule and profile', () => {
  using space = workspace(original)
  const path = join(space.root, 'report.json')
  const lookup = (checks?: string) =>
    exampleDescribe(compileIndex(space.root, { checks }), ['rock', 'leaf']).items.map((i) => i.checks[0])
  assert.deepEqual(
    lookup().map((r) => r.status),
    ['unverified', 'unverified'],
  )
  const previous = observations(space.root)
  space.write(report(previous))
  const matched = lookup(path)
  assert.deepEqual(
    matched.map((r) => r.status),
    ['matched', 'matched'],
  )
  space.write({ 'docs/guides/demo.ko.md': '# New guide\n\nEdited text' })
  assert.deepEqual(lookup(path), matched)
  const edits = [
    ['sources', 'examples/rock.wgsl', 'shader changed'],
    ['engine', 'src/index.ts', 'export function plant(){return 2}'],
    ['input', manifest, JSON.stringify(cases).replace('"seed":5', '"seed":42')],
    ['config', 'package-lock.json', '{"version":2}'],
    ['checker', 'examples/checks.ts', 'export const version=2'],
    ['environment', manifest, JSON.stringify(cases).replace('wgsl', 'glsl')],
  ]
  for (const [axis, file, content] of edits) {
    space.write({ [file]: content })
    const [rock, leaf] = lookup(path)
    assert.equal(rock.status, 'stale', axis)
    assert.deepEqual(rock.changed, [axis])
    assert.deepEqual(rock.observed, matched[0].observed)
    if (['sources', 'engine', 'input'].includes(axis)) assert.deepEqual(leaf, matched[1])
    space.write({ [file]: original[file] })
  }
  space.write(report(observations(space.root, 'new mismatch')))
  assert.deepEqual(
    lookup(path).map((r) => r.status),
    ['failed', 'failed'],
  )
  space.write({ 'examples/rock.scene.ts': 'export default (name:string) => import(name)' })
  assert.equal(lookup(path)[0].status, 'stale')
  space.write({
    'examples/rock.scene.ts': original['examples/rock.scene.ts'],
    'examples/rock.wgsl': undefined,
  })
  const unknown = lookup(path)[0]
  assert.equal(unknown.status, 'stale')
  assert.equal(unknown.changed.length, 6)
  assert.equal(checkStatus({ ...previous[0].check, current: null }).status, 'stale')
})
test('E2: a rehashed recording cannot claim device measurements or vice versa', () => {
  using space = workspace(original)
  space.write(report(observations(space.root)))
  const { hash, ...index } = compileIndex(space.root, { checks: join(space.root, 'report.json') })
  const check = index.catalog.checks[0]
  assert.ok(check.result)
  const valid = () => currentSchema.safeParse({ ...index, hash: hashContent(index) }).success
  assert.equal(hashContent(index), hash)
  check.scope = 'recording'
  check.result.observed.outcome = 'submitted'
  assert.ok(valid())
  check.result.observed.outcome = 'measured'
  assert.equal(valid(), false)
  check.scope = 'device'
  check.result.observed.outcome = 'submitted'
  assert.equal(valid(), false)
})

test('E2: changed artifacts, altered summaries, duplicate or orphaned records abort publication', () => {
  using space = workspace(original)
  const rows = observations(space.root)
  const read = () => compileIndex(space.root, { checks: join(space.root, 'report.json') })
  const ref = rows[0].check.result.artifact.ref
  space.write({ ...report(rows), [ref]: '{}' })
  assert.throws(read, /artifact/)
  space.write(report([...rows, rows[0]]))
  assert.throws(read, /Duplicate/)
  const tampered = structuredClone(rows)
  tampered[0].check.result.verdict = 'fail'
  space.write(report(tampered))
  assert.throws(read, /artifact/)
  space.write({ ...report(rows), [ref]: undefined })
  assert.throws(read, /ENOENT/)
  space.write({ ...report(rows), [manifest]: JSON.stringify({ ...cases, cases: cells.slice(1) }) })
  assert.throws(read, /matching check/)
})
