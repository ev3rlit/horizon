import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  parseWorld,
  serializeWorld,
  decodeElevation,
  terrainMesh,
  surfaceAt,
  terrainProbe,
  trailGuide,
  geometryKeys,
  quality,
  evaluate,
  cameraAt,
  surveyCamera,
} from '../src/engine/index'
import { materialKey, sceneKey } from '../src/three/scene-key'

const profiles = JSON.parse(readFileSync('assets/sky/sources.json', 'utf8'))
const refs = new Set(
  JSON.parse(readFileSync('docs/references/ranges.json', 'utf8')).photos.map(
    (p: { serial: string }) => p.serial,
  ),
)
test('The calibrated sky uses only whitelisted, local profiles and recompiles no terrain', () => {
  const w = parseWorld(readFileSync('worlds/06-skye.json', 'utf8'))
  const edited = structuredClone(w)
  for (const [id, profile] of Object.entries(profiles) as [
    string,
    { packed: string; peakSine: number; width: number },
  ][]) {
    assert.ok(profile.width === 2048 && profile.peakSine > 0 && profile.peakSine < 1)
    const bytes = readFileSync('assets/sky/' + id + '.jpg')
    assert.equal(createHash('sha256').update(bytes).digest('hex'), profile.packed)
    const next = parseWorld(JSON.stringify({ ...w, environment: { ...w.environment, skylight: id } }))
    assert.deepEqual(geometryKeys(next), geometryKeys(w))
    if (id !== w.environment.skylight) {
      assert.notEqual(materialKey(next), materialKey(w))
      assert.notEqual(sceneKey(next), sceneKey(w))
    }
  }
  edited.environment.azimuth += 11
  edited.environment.clouds = 0.17
  edited.environment.elevation = 1
  assert.equal(materialKey(edited), materialKey(w))
  assert.equal(sceneKey(edited), sceneKey(w))
  assert.throws(() =>
    parseWorld(JSON.stringify({ ...w, environment: { ...w.environment, skylight: 'fictitious' } })),
  )
  const initial = JSON.parse(readFileSync('worlds/01-boreal.json', 'utf8'))
  initial.environment.skylight = 'veiled'
  assert.throws(() => parseWorld(JSON.stringify(initial)))
})
for (const id of ['06-skye', '07-wadi-rum']) {
  test(id + ' keeps walk, viewpoints, cover and camera clearances on the generated ground', async () => {
    const w = parseWorld(readFileSync('worlds/' + id + '.json', 'utf8'))
    const field = w.terrain.elevation!,
      trail = field.trail!
    assert.deepEqual(parseWorld(serializeWorld(w)), w)
    assert.equal(w.render.passes?.volume, false)
    assert.ok(w.groundCover && w.render.rockDetail === 'compact' && w.render.resolution === 0.75)
    assert.ok(Object.hasOwn(profiles, w.environment.skylight!))
    const grid = await decodeElevation(field.id, readFileSync('worlds/relief/' + field.id + '.r16.gz'))
    const t = terrainMesh(w, w.render.terrainCells, grid)
    assert.ok(t.indices.length / 3 <= 2 * w.render.terrainCells ** 2 * 1.05)
    const route = trailGuide(trail)
    assert.ok(route.length > 500)
    const y = (d: number) => surfaceAt(t, ...route.point(d))
    for (let d = 0; d <= route.length; d++) {
      const p = terrainProbe(t, ...route.point(d))
      assert.ok(
        p.span <= 1 && Math.abs(y(d - 1.25) - y(d + 1.25)) / 2.5 <= trail.gradeLimit! * 0.01 + 0.015,
      )
    }
    assert.ok(w.bookmarks!.length >= 8)
    for (const m of w.bookmarks!) {
      assert.ok(m.reference && refs.has(m.reference))
      assert.ok(m.eye[1] - surfaceAt(t, m.eye[0], m.eye[2]) >= 1)
    }
    const minimum = surveyCamera(w, t).minimum
    assert.ok(minimum && minimum.meters >= 1.6)
    const end = w.camera.at(-1)!.at
    for (let i = 0; i <= end * 24; i++) {
      const {
        eye: [x, , z],
      } = cameraAt(w.camera, i / 24)
      assert.ok(route.nearest(x, z).distance < 0.15)
    }
    for (const mode of ['draft', 'balanced', 'full'] as const) {
      const next = quality(w, mode)
      assert.deepEqual(geometryKeys(next), geometryKeys(w))
      for (const sec of [0, end * 0.5, end]) {
        assert.deepEqual(evaluate(w, sec).pose, evaluate(next, sec).pose)
        assert.deepEqual(evaluate(w, sec).sun, evaluate(next, sec).sun)
      }
    }
  })
}
