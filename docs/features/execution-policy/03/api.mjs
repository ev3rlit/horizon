import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { standardSchemas } from 'everlight-engine/schemas'
const read = (file) => JSON.parse(readFileSync(file))
const inventory = read('docs/features/declaration-api/public-api.json')
const index = read('dist/core/api.json')
const expected = {
  cpu: 'AlgorithmBinding Facts Lifetime Part Policy Rule adaptive algorithm available balance compose fixed limit lowLatency parallel reserve roundRobin scale serial throughput fresh register reuse policySchema',
  'cpu/node': 'borrow workers',
  'cpu/web': 'borrow workers',
  execution:
    'AdapterBinding Decision Job OpenGroup Opened PolicyHost RequestOptions Requested Workload batch policy request withPolicy adapters host PolicyHost.close PolicyHost.open PolicyHost.openTogether PolicyHost.inspect Opened.checkpoint Opened.close Opened.decision Opened.execution',
}
let covered = 0
for (const [key, values] of Object.entries(expected)) {
  const entry = 'everlight-engine/' + key
  const module = index.modules.find((m) => m.path === entry)
  for (const name of values.split(' ')) {
    const matches = Object.entries(inventory[entry]).filter(([, list]) => list.includes(name))
    assert.equal(matches.length, 1, entry + '#' + name)
    const names = matches[0][0] === 'type' ? module.types : module.values
    assert(names.includes(name), entry + '#' + name)
    covered++
  }
}
const names = [
  'runtime',
  'tests',
  'executionBatch',
  'executionBatchRequest',
  'executionBatchSnapshot',
  'cpuUsage',
  'worldDrive',
  'worldDriver',
  'worldLimits',
]
for (const name of names)
  assert.deepEqual(standardSchemas.json(name).value, read('docs/schemas/' + name + '.schema.json'), name)
const ids = [
  'cpu#adaptive',
  'cpu#register',
  'cpu/node#workers',
  'cpu/web#workers',
  'execution#host',
  'execution#request',
  'execution#batch',
  'execution#withPolicy',
].map((s) => 'everlight-engine/' + s)
for (const part of [ids.slice(0, 4), ids.slice(4, 7), ids.slice(7)]) {
  const lookup = JSON.parse(
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'packages/cli/src/main.ts', 'describe', 'api', part.join(','), '--json'],
      { encoding: 'utf8' },
    ),
  )
  assert(lookup.ok)
  assert.deepEqual(
    lookup.value.items.map((v) => v.id),
    part,
  )
}
assert(index.guides.some((g) => g.id === 'architecture/multicore'))
console.log({ covered, schemas: names.length, cli: ids.length })
