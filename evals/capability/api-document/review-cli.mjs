/** Compare the source and packaged CLIs against the same checked publication.
 * Run after building dist/core/api.json and the CLI. Only the temporary project is mutated. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const legacy = process.argv[2]
if (!legacy) throw Error('Expected a format-2 index path')
const root = resolve(import.meta.dirname, '../../..')
const source = ['--import', 'tsx', 'packages/cli/src/main.ts']
const packed = ['artifacts/cli/dist/everlight.mjs']
const current = readFileSync(join(root, 'dist/core/api.json'), 'utf8')
const index = JSON.parse(current)
assert.equal(index.schemaVersion, 3)
assert.equal(index.functions.filter(({ source }) => source.file.startsWith('examples/')).length, 0)
const checks = []
function compare(args, error, project) {
  const command = [...args, '--json', '--read-only']
  if (project) command.push('--project', project)
  function run(entry) {
    const child = spawnSync(process.execPath, [...entry, ...command], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      timeout: 90000,
    })
    assert.ifError(child.error)
    assert.equal(child.status, error ? 1 : 0, (child.stderr || child.stdout).slice(0, 500))
    const body = JSON.parse(child.stdout || child.stderr)
    assert.equal(body.ok, !error)
    if (error) assert.equal(body.error.code, error)
    return error ? body.error : body.value
  }
  const result = run(source)
  assert.deepEqual(run(packed), result, args.join(' '))
  checks.push({ args, status: error ?? 'ok', ...(error && { reason: result.context?.reason }) })
  return result
}

const ranks = []
const keys = ['ground', 'water', 'resolve', 'resolve']
for (const [i, term] of ['검은 모래', '체적 구름', '시간축 렌더링', 'temporalResolve'].entries()) {
  const { items } = compare(['find', 'guide', term, '--limit', '3'])
  const rank = items.findIndex(
    (row) =>
      row.id.startsWith('rendering/shore#') &&
      row.section.startsWith(
        ['검은 모래 지형', '체적 구름과 물', '시간축 렌더링으로 교체', '시간축 렌더링으로 교체'][i],
      ),
  )
  assert.ok(rank >= 0, term)
  ranks.push(rank + 1)
  const { guides } = compare(['describe', 'guide', items[rank].id])
  assert.equal(guides[0].links[0].ref, 'rendering/shore#' + keys[i])
  if (keys[i] === 'resolve')
    assert.ok(guides[0].text.includes("render.remove('resolve.bilinear', 'feature')"))
}
const features = '@everlight/rendering/features'
const names = ['terrain', 'deferredLighting', 'cloudLayer', 'waterShading', 'temporalResolve']
const paths = compare(['describe', 'api', names.join(','), '--module', features]).items
for (const [i, name] of names.entries()) {
  const found = paths.find((p) => p.id === features + '#' + name)
  assert.ok(
    found.guideRefs.includes('rendering/shore#' + ['ground', 'ground', 'water', 'water', 'resolve'][i]),
  )
}
assert.equal(compare(['get', 'example', '--module', features]).total, 6)
const grants = compare(['find', 'example', '--api', 'grant', '--module', 'gameplay'])
assert.deepEqual(
  grants.items.map((i) => [i.id, i.callCount]),
  [['deskwar/gather', 5]],
)
const terrain = compare(['find', 'example', '--api', features + '#terrain'])
assert.equal(terrain.items.find((i) => i.id === 'rendering/water/calm').call.state, 'excluded')
const targets = [...new Set(index.catalog.checks.map((c) => c.example + '@' + c.variant))]
const details = compare(['describe', 'example', targets.join(',')])
assert.equal(details.index.hash, index.hash)
assert.equal(details.items.length, targets.length)
for (const { example, variant, scope, profile, checkId, result } of index.catalog.checks) {
  const item = details.items.find((i) => i.id === example && i.variant === variant)
  const published = item.checks.find(
    (c) => c.profile === profile && c.scope === scope && c.checkId === checkId,
  )
  assert.equal(published.status, 'matched')
  assert.deepEqual(published.observed, result.observed)
}
assert.deepEqual(compare(['describe', 'example', 'calm,none,calm@lost']).missing, ['none', 'calm@lost'])
assert.equal(compare(['find', 'example', 'zzzunknown']).total, 0)
compare(['find', 'example', '--api', 'terrain'], 'api.ambiguous')
compare(['find', 'example', '--api', 'waterScene'], 'api.missing')
compare(
  ['find', 'example', '--api', features + '#terrain', '--module', 'gameplay'],
  'api.moduleMismatch',
)
const project = mkdtempSync(join(tmpdir(), 'api-document-review-'))
try {
  const dir = join(project, 'node_modules/everlight-engine')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'everlight-engine', exports: { './api.json': './api.json' } }),
  )
  for (const [reason, bytes] of [
    ['legacy', readFileSync(legacy)],
    ['unsupported', '{"schemaVersion":4}'],
    ['invalid', '{'],
    ['hashMismatch', JSON.stringify({ ...index, typescript: 'changed' })],
  ]) {
    writeFileSync(join(dir, 'api.json'), bytes)
    if (reason === 'legacy') compare(['get', 'guide'], undefined, project)
    const failure = compare(['get', 'example'], 'api.index', project)
    assert.equal(failure.context.reason, reason)
  }
} finally {
  rmSync(project, { recursive: true, force: true })
}
console.log(
  JSON.stringify(
    { hash: index.hash, ranks, api: paths.length, checks, observations: index.catalog.checks.length },
    null,
    2,
  ),
)
