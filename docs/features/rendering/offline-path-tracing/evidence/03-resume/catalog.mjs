// Check generated public entry points and resolve representative calls through the official CLI.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const catalog = JSON.parse(readFileSync('dist/core/api.json'))
const entries = ['@everlight/rendering/offline', '@everlight/rendering/offline/node']
const modules = entries.map((id) => {
  const m = catalog.modules.find((m) => m.path === id)
  assert(m?.summary?.length > 0)
  return { id, source: m.source, summary: m.summary }
})
const functions = catalog.functions
  .filter(
    (f) => entries.includes(f.module) || f.id === '@everlight/rendering/features#surfaceObservation',
  )
  .map((f) => {
    assert(f.summary?.length && f.signatures.length, f.id)
    return { id: f.id, summary: f.summary }
  })
const names = ['freezeFrame', 'observeCenters', 'nativeExecutor', 'pathSamples', 'readPolicy']
const response = JSON.parse(
  execFileSync(
    process.execPath,
    ['--import', 'tsx', 'packages/cli/src/main.ts', 'describe', 'api', names.join(','), '--json'],
    { maxBuffer: 4 * 1024 * 1024, timeout: 120000 },
  ),
)
assert(response.ok && response.value.index.hash === catalog.hash)
const lookups = response.value.items.map(({ id, summary, signatures }) => {
  assert(signatures.length)
  assert.equal(functions.find((f) => f.id === id)?.summary, summary)
  return { id, signatures }
})
assert.deepEqual(lookups.map(({ id }) => id.split('#')[1]).sort(), names.sort())
console.log(
  JSON.stringify(
    {
      schema: catalog.schemaVersion,
      typescript: catalog.typescript,
      index: catalog.hash,
      modules,
      functions,
      lookups,
    },
    null,
    2,
  ),
)
