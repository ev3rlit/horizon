import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { decodeElevation, readElevation } from '../../../src/engine/elevation.js'
import { compileField, elevationPatch, point } from '../../../src/engine/field/index.js'
import { createRegistry, execute, unwrap, type Environment } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { project } from './sessions.js'
import { cli, processRun, root } from './process.js'

const inspect = ['inspect', 'elevation', 'Survey', '--relief', '.']
const region = (id: string, column = 1, row = 1, columns = 3, rows = 3) => [
  'export',
  'elevation',
  id,
  '--column',
  String(column),
  '--row',
  String(row),
  '--columns',
  String(columns),
  '--rows',
  String(rows),
]
function bytes() {
  const data = Buffer.alloc(2 * 25)
  for (let i = 0; i < 25; i++) data.writeUInt16LE((1024 + 300 + i) * 8, i * 2)
  return Uint8Array.from(gzipSync(data))
}
test('inspect the original binary and export a cropped height field with its cubic neighbours, using project-scoped files', async (t) => {
  const { dir, call, flags } = await project(t)
  const file = join(dir, 'Survey.r16.gz')
  const input = bytes()
  await writeFile(file, input)
  assert.deepEqual(call(inspect).value, { id: 'Survey', file: './Survey.r16.gz', side: 5, samples: 25 })
  const raw = processRun([
    ...region('Survey'),
    '--relief',
    '.',
    ...flags,
    '--pass-through',
    '--read-only',
  ])
  assert.equal(raw.status, 0, raw.stderr + raw.stdout)
  const patch = JSON.parse(raw.stdout)
  const decoded = await decodeElevation('Survey', input)
  assert.deepEqual(patch, unwrap(elevationPatch(decoded, { column: 1, row: 1, columns: 3, rows: 3 })))
  const plan = compileField(patch)
  assert.deepEqual(plan.bounds, { unit: 'm', min: 306, max: 318 })
  assert.deepEqual(plan.lattice.x, { min: -8000, max: 8000, count: 3 })
  assert.deepEqual(patch.values, Array.from(decoded.heights))
  await writeFile(join(dir, 'area.json'), raw.stdout)
  const at = point(plan.lattice.space, 0, 0)
  assert.deepEqual(
    call(['query', 'field', '-f', 'area.json', '--point', '-'], 0, JSON.stringify(at)).value,
    { kind: 'quantity', unit: 'm', value: 312 },
  )
  assert.deepEqual(await readFile(file), Buffer.from(input))
})
test('an actual Stokksnes window samples the same positions as the published raw grid reader', async () => {
  const binary = await readFile(root + 'examples/studio/worlds/relief/stokksnes.r16.gz')
  const grid = await decodeElevation('stokksnes', binary)
  const center = (grid.side - 1) / 2
  // The exact centre lies at sea level. Use a mountain slope 4 km north.
  const studio = ['--project', 'examples/studio']
  const source = [...region('stokksnes', center - 4, (center * 3) / 4 - 4, 9, 9), ...studio]
  const patch = cli(source).value
  const { space } = patch.lattice
  assert.equal(patch.unit, 'm')
  assert.equal(patch.values.length, 121)
  const x = [-20.5, 0, 10.25],
    z = [-3987.5, -4000, -4004]
  const readings = cli(
    ['query', 'field', '--stdin', '--point', 'packages/cli/examples/ridge.point.json'],
    1,
    JSON.stringify(patch),
  )
  assert.equal(readings.error.code, 'field.space')
  const plan = compileField(patch)
  const expected = x.map((a, i) => readElevation(grid, a, z[i]))
  assert.equal(expected[1], 423.5)
  assert.equal(new Set(expected).size, 3)
  assert.deepEqual(
    x.map((a, i) => unwrap(plan.read(point(space, a, z[i]))).value),
    expected,
  )
  assert.equal(cli([...region('stokksnes', 0, 0, 255, 255), ...studio], 1).error.code, 'field.capacity')
})
test('a missing or malformed relief, an escaping symlink and invalid windows cannot produce partial declarations', async (t) => {
  const { dir, call } = await project(t)
  const args = [...region('Survey'), '--relief', '.']
  const bad = call(args, 1)
  assert.equal(bad.error.code, 'world.elevation')
  assert.equal(bad.error.context.file, './Survey.r16.gz')
  await writeFile(join(dir, 'Survey.r16.gz'), gzipSync(Buffer.alloc(6)))
  assert.equal(call(args, 1).error.code, 'world.elevation')
  await symlink(root + 'examples/studio/worlds/relief/stokksnes.r16.gz', join(dir, 'Outside.r16.gz'))
  const outside = call([...region('Outside'), '--relief', '.'], 1)
  assert.equal(outside.error.cause.code, 'file.scope')
  await writeFile(join(dir, 'Survey.r16.gz'), bytes())
  for (const [argv, code] of [
    [region('Survey', 4), 'field.window'],
    [region('Survey', 0, 0, 1), 'schema.invalid'],
    [region('Survey', -1), 'schema.invalid'],
  ] as const) {
    const out = call([...argv, '--relief', '.'], 1)
    assert.equal(out.error.code, code)
    assert.ok(!('value' in out))
  }
  assert.equal(call(['inspect', 'elevation', '../Other'], 1).error.code, 'schema.invalid')
})
test('an SDK elevation operation requires an authorized binary reader and never loads text or decodes a cancelled request', async () => {
  const registry = createRegistry()
  let reads = 0
  const host: Environment = {
    project: '.',
    permissions: ['read', 'filesystem'],
    read: async () => assert.fail('unexpected input'),
    readBinary: async (file) => {
      assert.equal(file, 'worlds/relief/Survey.r16.gz')
      reads++
      return bytes()
    },
  }
  const cmd = parseArgv(region('Survey'), registry, 'survey').command
  const denied = await execute(cmd, { ...host, permissions: ['read'] }, registry)
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  const missing = await execute(cmd, { ...host, readBinary: undefined }, registry)
  assert.ok(!missing.ok)
  assert.equal(missing.error.code, 'storage.unavailable')
  assert.equal(reads, 0)
  const success = await execute(cmd, host, registry)
  assert.ok(success.ok, JSON.stringify(success))
  assert.equal(reads, 1)
  const controller = new AbortController()
  const cancelled = await execute(
    cmd,
    {
      ...host,
      signal: controller.signal,
      readBinary: async () => {
        controller.abort()
        return new Uint8Array(0)
      },
    },
    registry,
  )
  assert.ok(!cancelled.ok)
  assert.equal(cancelled.error.code, 'command.cancelled')
})
