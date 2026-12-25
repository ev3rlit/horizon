// Check the real compressed rasters, including boundaries, independently of
// the CLI's decoder and the field compiler's padding and interpolation.
import assert from 'node:assert/strict'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { decodeElevation, readElevation } from '../../../src/engine/elevation.ts'
import { parseArgv } from '../src/argv.ts'
import { createRegistry, execute } from '../src/index.ts'
import { localEnvironment } from '../src/node.ts'
import { root } from './process.ts'
import { followGround } from './terrain-motion.mjs'

const registry = createRegistry()
const env = localEnvironment(root, { permissions: ['read', 'filesystem', 'execute'] })
async function call(argv, documents = {}, error) {
  const command = parseArgv(argv, registry, 'survey', root).command
  const result = await execute(
    command,
    {
      ...env,
      async read(file) {
        assert.ok(Object.hasOwn(documents, file), file)
        return JSON.stringify(documents[file])
      },
    },
    registry,
  )
  if (error) {
    assert.equal(result.ok, false)
    assert.ok(!('value' in result))
    assert.equal(result.error.code, error)
    return result
  }
  if (!result.ok) assert.fail(JSON.stringify(result))
  return result.value
}

const base = join(root, 'examples/studio/worlds/relief')
const files = (await readdir(base)).filter((name) => name.endsWith('.r16.gz')).sort()
for (const name of [
  'jungfrau',
  'krossa',
  'landmannalaugar',
  'matterhorn',
  'namib',
  'romsdalen',
  'stokksnes',
])
  assert.ok(files.includes(name + '.r16.gz'), 'Missing elevation asset ' + name)
const records = []
for (const file of files) {
  const id = file.slice(0, -'.r16.gz'.length)
  const bytes = await readFile(join(base, file))
  const raw = gunzipSync(bytes)
  const side = Math.sqrt(raw.length / 2)
  const original = (index) => raw.readUInt16LE(index * 2) / 8 - 1024
  assert.ok(Number.isInteger(side) && side >= 33)
  const grid = await decodeElevation(id, bytes)
  assert.deepEqual(await call(['inspect', 'elevation', id]), {
    id,
    file: 'examples/studio/worlds/relief/' + file,
    side,
    samples: side * side,
  })
  let high = 0
  for (let i = 1; i < side * side; i++) if (original(i) > original(high)) high = i
  const axis = (index) => -16000 + (32000 * index) / (side - 1)
  const middle = (i, margin) => Math.max(margin, Math.min(side - 1 - margin, i))
  const col = middle(high % side, 16)
  const row = middle(Math.floor(high / side), 8) - 8
  let vertices = 0,
    interpolated = 0,
    rejected = 0
  // Reproducible fractional coordinates, including both sides of the peak.
  let seed = 317
  function fraction() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
  let landing
  const seam = []
  for (const [column, start, edge] of [
    [0, 0],
    [side - 17, side - 17],
    [col - 16, row, 16],
    [col, row, 0],
  ]) {
    const field = await call([
      'export',
      'elevation',
      id,
      '--column',
      String(column),
      '--row',
      String(start),
      '--columns',
      '17',
      '--rows',
      '17',
    ])
    const source = ['field', '-f', 'field.json']
    const documents = { 'field.json': field }
    const space = { id, unit: 'm' }
    assert.deepEqual(await call(['compile', ...source], documents), field)
    const report = await call(['inspect', ...source], documents)
    const route = { space, x: [], z: [] }
    const expected = []
    function add(i, j, height) {
      const x = axis(column + i),
        z = axis(start + j)
      route.x.push(x)
      route.z.push(z)
      expected.push(height ?? readElevation(grid, x, z))
    }
    for (let j = 0; j <= 16; j++)
      for (let i = 0; i <= 16; i++) {
        add(i, j, original((start + j) * side + column + i))
        vertices++
      }
    assert.deepEqual(report.field.bounds, {
      unit: 'm',
      min: Math.min(...expected),
      max: Math.max(...expected),
    })
    if (edge !== undefined && !landing && expected.includes(original(high))) {
      landing = await followGround(call, field, report.field, route, expected)
    }
    const firstFraction = expected.length
    for (let k = 0; k < 256; k++) {
      add(fraction() * 16, fraction() * 16)
      interpolated++
    }
    const offset = expected.length
    if (edge !== undefined) for (let k = 0; k <= 64; k++) add(edge, k / 4)
    const query = ['query', ...source, '--columns', 'positions.json']
    documents['positions.json'] = route
    const got = await call(query, documents)
    assert.equal(got.unit, 'm')
    assert.equal(got.values.length, expected.length)
    for (const [index, height] of expected.entries())
      assert.equal(
        got.values[index],
        height,
        [id, column, start, index, route.x[index], route.z[index]].join('/'),
      )
    if (edge !== undefined) seam.push(got.values.slice(offset))
    const here = await call([
      'create',
      'point',
      id,
      '--unit',
      'm',
      '--x',
      String(route.x[firstFraction]),
      '--z',
      String(route.z[firstFraction]),
    ])
    assert.deepEqual(
      await call(['query', ...source, '--point', 'here.json'], { ...documents, 'here.json': here }),
      { kind: 'quantity', unit: 'm', value: got.values[firstFraction] },
    )
    route.x.push(axis(column + 17))
    route.z.push(axis(start))
    const failed = await call(query, documents, 'field.outside')
    assert.deepEqual(failed.error.path, ['x', expected.length])
    rejected++
  }
  assert.ok(landing, id)
  assert.equal(seam[0].length, 65)
  assert.deepEqual(seam[1], seam[0])
  assert.deepEqual(await readFile(join(base, file)), bytes)
  records.push({
    id,
    side,
    peak: original(high),
    vertices,
    interpolated,
    shared: seam[0].length,
    rejected,
    ...landing,
  })
}
const output = join(root, 'artifacts/cli')
await mkdir(output, { recursive: true })
await writeFile(join(output, 'elevation-survey.json'), JSON.stringify(records, null, 2) + '\n')
console.table(records)
