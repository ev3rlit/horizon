import assert from 'node:assert/strict'
import test from 'node:test'
import { sampleRaster } from '@everlight/rendering/features'
import { readFileSync } from 'node:fs'
import type { Recipe } from '../src/authoring.js'
import { generateTerrain } from '../src/terrain.js'
const read = (): Recipe =>
  JSON.parse(
    readFileSync(
      new URL(
        '../../../docs/features/procedural-world/verification/red-mesa.world.json',
        import.meta.url,
      ),
      'utf8',
    ),
  )
test('west doors retain keys across a new finish, changed bay width or removed module', () => {
  const a = generateTerrain(read(), undefined, true)
  assert.deepEqual(
    a.buildings.map((b) => [b.id, b.bays]),
    [
      ['garage', 4],
      ['shed', 4],
    ],
  )
  const edit = read(),
    args = edit.nodes[5].args
  args.overrides[0].finish = 'sand'
  const b = generateTerrain(edit, a, true)
  assert.equal(b.buildings[0].finish, 'sand')
  assert.equal(a.buildings[0].finish, 'oxide')
  assert.equal(a.sites, b.sites)
  assert.equal(a.raster, b.raster)
  assert.deepEqual(a.obstacles, b.obstacles)
  args.buildings[0].bayM = 7
  args.overrides.push({ key: ['garage', 'west', 'bay-4', 'door'], finish: 'rust' })
  const c = generateTerrain(edit, b, true)
  assert.equal(c.buildings[0].bays, 3)
  assert.equal(c.buildings[0].modules[0].centerZ, 239)
  assert.deepEqual(c.unresolved, [args.overrides[1].key])
  args.buildings[0].minXZ = [246, 252]
  assert.throws(() => generateTerrain(edit, c, true), /pw.parcel/)
  const blocked = read()
  blocked.nodes[2].args.reserve.halfAngleDeg = 20
  assert.throws(() => generateTerrain(blocked, a, true), /pw.parcel/)
})
test('sites have one owner, keep off paving and never move to fill holes left by excluded candidates', () => {
  const a = generateTerrain(read(), undefined, true)
  assert.ok(a.sites.length > 1000)
  assert.equal(new Set(a.sites.map((s) => JSON.stringify(s.key))).size, a.sites.length)
  assert.ok(a.distribution.decisions.length <= 1024)
  for (const p of a.sites) {
    assert.equal(a.ground(p.x, p.z).surface, 'soil')
    assert.equal(p.y, Math.min(sampleRaster(a.raster, p.x, p.z), a.visible(p.x, p.z)))
  }
  const armed = read()
  armed.nodes[2].args.anchors[5].offsetM = 12
  const b = generateTerrain(armed, a, true)
  const old = a.sites.filter((s) => b.ground(s.x, s.z).surface === 'asphalt')
  assert.ok(old.length > 0)
  const keys = new Set(b.sites.map((s) => JSON.stringify(s.key)))
  for (const p of old) assert.equal(keys.has(JSON.stringify(p.key)), false)
  const retained = (land: typeof a) => land.sites.filter((s) => s.z > 850)
  assert.deepEqual(retained(b), retained(a))
})
