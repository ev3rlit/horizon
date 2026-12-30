// Run after build:core. Verify the public subpaths and JSON schemas used by this feature.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { audit, surface } from '../../packages/capability/src/surface.ts'
import { coreEntries } from '../../scripts/core-entries.mjs'
import { standardSchemas } from '../../dist/core/schemas/index.js'

const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const core = read('package.json')
const indexes = read('dist/core/api.json')
const modules = [
  'everlight-engine',
  'everlight-engine/core',
  'everlight-engine/composition',
  'everlight-engine/cpu',
  'everlight-engine/cpu/node',
  'everlight-engine/cpu/web',
  'everlight-engine/cpu/worker',
  'everlight-engine/execution',
  'everlight-engine/runtime',
  'everlight-engine/worlds',
  'everlight-engine/hosting/workers',
  'everlight-engine/geometry',
  '@everlight/rendering/execution',
]
const packages = readdirSync('packages')
  .map((n) => join('packages', n, 'package.json'))
  .filter(existsSync)
  .map(read)
const published = surface(indexes, [{ ...core, ...coreEntries(core) }, ...packages])
const listed = read('docs/features/declaration-api/public-api.json')
const subset = (table) =>
  Object.fromEntries(
    modules.map((name) => {
      assert(table[name], name)
      return [name, table[name]]
    }),
  )
assert.deepEqual(audit(subset(listed), subset(published)), [])
const schemas = [
  'broadcastStats',
  'cpuUsage',
  'executionBatch',
  'executionBatchRequest',
  'executionBatchSnapshot',
  'explanation',
  'worldControl',
  'worldDrive',
  'worldDriver',
  'worldLimits',
]
for (const id of schemas) {
  const result = standardSchemas.json(id)
  assert(result.ok, id)
  assert.deepEqual(result.value, read('docs/schemas/' + id + '.schema.json'), id)
}
assert(indexes.guides.some((g) => g.id === 'architecture/multicore'))
const expected = [
  'everlight-engine/cpu/node#nodeCpuPool',
  'everlight-engine/cpu/web#webCpuPool',
  'everlight-engine/worlds#asWorldPool',
  'everlight-engine/execution#createExecutionHost',
  'everlight-engine#runtime.runAsync',
  'everlight-engine/worlds#registerWorldDriver',
  '@everlight/rendering/execution#terrainExecution',
  'everlight-engine/hosting/workers#openWorldRoom',
  'everlight-engine/composition#Simulation.broadcastStats@instance',
]
const describe = JSON.parse(
  execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'packages/cli/src/main.ts',
      'describe',
      'api',
      'nodeCpuPool,webCpuPool,asWorldPool,createExecutionHost,runAsync,registerWorldDriver,terrainExecution,openWorldRoom,Simulation.broadcastStats',
      '--json',
    ],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
  ),
)
assert(describe.ok)
assert.deepEqual(
  describe.value.items.map((i) => i.id),
  expected,
)
console.log(
  modules.length,
  'public entry points,',
  schemas.length,
  'schemas, 9 CLI lookups and guide verified',
)
