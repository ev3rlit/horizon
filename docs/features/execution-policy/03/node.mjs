import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const dir = readFileSync('dist/policy-03/directory', 'utf8')
const client = await import(join(dir, 'node/client.mjs'))
const spawned = []
process.on('worker', (w) => spawned.push(new Promise((resolve) => w.once('exit', () => resolve()))))
const result = { node: process.version }
for (const reuse of [true, false]) {
  const start = spawned.length
  const r = await client.lifetime(reuse)
  await Promise.all(spawned)
  assert.equal(spawned.length - start, r.launched)
  result[reuse ? 'reuse' : 'fresh'] = r
}
result.integration = await client.integration()
await Promise.all(spawned)
result.createdAndExited = spawned.length
console.log(JSON.stringify(result, null, 2))
