import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { fixture, forest, control, manifestName } from './fixture.mjs'
import { inspectFiles } from './verify.mjs'

test('the independent disk check rejects a second change, wrong encoding or changed sibling bytes', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'everlight-verify-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const baseline = await fixture(dir, 'untouched')
  const live = await fixture(dir, 'edited')
  const verify = () => inspectFiles(baseline.root, live.root, forest)
  await assert.rejects(verify)
  const world = structuredClone(live.world)
  world.architecture.features.find((f) => f.id === 'east-guard').height = 510
  await live.write(forest, JSON.stringify(world))
  await assert.rejects(verify, /YAML/)
  await live.write(forest, stringify({ ...world, seed: world.seed + 1 }))
  await assert.rejects(verify)
  await live.write(forest, stringify(world))
  const result = await verify()
  assert.deepEqual(result.heights, { 'east-guard': 510, 'west-guard': 470 })
  for (const sibling of [control, manifestName]) {
    await live.write(sibling, Buffer.concat([live.bytes[sibling], Buffer.from(' ')]))
    await assert.rejects(verify)
    await live.write(sibling, live.bytes[sibling])
  }
})
