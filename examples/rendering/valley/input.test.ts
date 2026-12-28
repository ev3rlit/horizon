import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { population, routeAt, placement, referenceDisk } from './input'
test('valley policy, complete cell directory and 2404 key frames replay', () => {
  const doc = readFileSync(
    new URL('../../../docs/features/graphics/v3/acceptance.ko.md', import.meta.url),
    'utf8',
  )
  const manifest = doc.split('```json\n')[1].split('\n```')[0]
  const hash = (x: string) => createHash('sha256').update(x).digest('hex')
  assert.equal(hash(manifest), 'db2f5d522e9dd9a557afa903f2954df85c5730285cde41074bf8fe0a5d6e7dc3')
  assert.equal(population, JSON.parse(manifest).minimum.world)
  const h = createHash('sha256')
  for (let id = 0; id < population; id += 400)
    h.update(JSON.stringify([placement(id), placement(id + 399)]))
  for (const key of ['A', 'B', 'C', 'D'] as const)
    for (let i = 0; i <= 600; i++) h.update(JSON.stringify(routeAt(key, i)))
  assert.equal(h.digest('hex'), 'f3345a63ea98a0c023726d4ad5491b2208afed9b80f198e2029f0e97662b0f2d')
  assert.throws(() => placement(population))
  assert.equal(referenceDisk(0, 0, 1, 0, 0, 128).toFixed(2), '0.79')
  assert.equal(routeAt('C', 120).removed, 50100000)
  assert.equal(routeAt('C', 480).removed, null)
  assert.equal(routeAt('D', 480).auxiliary, false)
})
