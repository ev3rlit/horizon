import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { Triangle, Vector3 } from 'three'
import type { ModelArtifact } from '../../../packages/engine/src/modeling/artifact'
import type { ProjectEvaluation } from '../../../packages/engine/src/modeling/project-plan'
import { assemble } from './assembly'
import { cabin, canopy } from './cab'
import { wipers } from './fittings'
import { mix } from './forming'
import { loadPickup, projectTruck } from './declarative'
import { defaults, layout, read } from './parameters'
import { ProjectEdits } from './project-edits'

const mesh = (artifact: ModelArtifact, id: string) => artifact.instances.find((i) => i.id === id)!.mesh

// Same 19 cross-sections per lip as wipers.test.ts. Retain the signed projection
// onto the closest triangle's outward normal so inside contacts cannot pass.
function contacts() {
  let sections = 0,
    worstMm = 0,
    minOutsideMm = Infinity
  const triangle = new Triangle(),
    point = new Vector3(),
    nearest = new Vector3(),
    normal = new Vector3()
  return {
    sample(artifact: ModelArtifact, preview: boolean) {
      const glass = mesh(artifact, 'canopy_glass'),
        blade = mesh(artifact, 'wiper_rubber')
      const segments = preview ? 5 : 8
      const perLip = 19 * (segments + 1) + 2 * segments
      assert.equal(blade.positions.length, 2 * perLip * 3)
      for (const start of [0, perLip])
        for (let i = 0; i < 19; i++) {
          const center = new Vector3()
          for (let k = 0; k < segments; k++)
            center.add(point.fromArray(blade.positions, 3 * (start + i * (segments + 1) + k)))
          center.multiplyScalar(1 / segments)
          let distance = Infinity,
            outside = NaN
          for (let j = 0; j < glass.indices.length; j += 3) {
            const v = glass.positions,
              k = glass.indices
            triangle.a.fromArray(v, k[j] * 3)
            triangle.b.fromArray(v, k[j + 1] * 3)
            triangle.c.fromArray(v, k[j + 2] * 3)
            triangle.closestPointToPoint(center, nearest)
            const d = nearest.distanceToSquared(center)
            if (d >= distance) continue
            distance = d
            outside = point.subVectors(center, nearest).dot(triangle.getNormal(normal)) * 1000
          }
          assert.ok(normal.z < 0, 'the closest face must point out through the front screen')
          minOutsideMm = Math.min(minOutsideMm, outside)
          worstMm = Math.max(worstMm, Math.abs(Math.sqrt(distance) * 1000 - 4))
          sections++
        }
    },
    result: () => ({ sections, worstMm, minOutsideMm }),
  }
}

test('editing the packaged front screen foot 21 → 23 mm lifts the sill, keeps the rear and frame, and drives both wiper lips', async (t) => {
  const edit = new ProjectEdits(
    projectTruck(await loadPickup()),
    () => {},
    (msg) => assert.fail(msg),
  )
  t.after(edit.model.dispose)
  const before = edit.state.model.artifact
  const path = 'cab.json'
  const original = edit.state.source.files.find((f) => f.path === path)!.text
  const key = '["choose","$back",4,21]'
  assert.equal(original.split(key).length, 2)
  const text = original.replace(key, '["choose","$back",4,23]')
  await edit.changeModule(path, text, edit.state.revision)
  const after = edit.state.model.artifact
  const reopened = await loadPickup(edit.serialize())
  assert.equal(reopened.source.files.find((f) => f.path === path)!.text, text)

  // The transparent sheet starts at v=.08. At v=0 the lower painted reveal
  // samples the center between trimmed edges. Repeat the original interpolation
  // to preserve the tiny Float32 X offset from binary rounding at the front.
  const old = cabin(layout(defaults))
  const a = mesh(before, 'canopy_body').positions,
    b = mesh(after, 'canopy_body').positions
  for (const back of [false, true]) {
    const trim = back ? 0.069 : 0.047
    const ref = old.screen(mix(trim, 1 - trim, 0.5), 0, back)
    const index = a.findIndex(
      (_, i) => i % 3 === 0 && ref.every((x, j) => a[i + j] === Math.fround(x / 1000)),
    )
    assert.ok(index >= 0, back ? 'rear foot' : 'front foot')
    assert.equal(a[index], b[index])
    assert.equal(a[index + 2], b[index + 2])
    assert.equal(b[index + 1], Math.fround((ref[1] + (back ? 0 : 2)) / 1000))
  }
  const oldGlass = mesh(before, 'canopy_glass').positions,
    newGlass = mesh(after, 'canopy_glass').positions
  const back = (34 + 1) * (16 + 1) * 3
  assert.equal(oldGlass.length, 2 * back)
  assert.deepEqual(newGlass.subarray(back), oldGlass.subarray(back))
  assert.ok(!isDeepStrictEqual(newGlass.subarray(0, back), oldGlass.subarray(0, back)))
  assert.ok(
    !isDeepStrictEqual(mesh(before, 'wiper_rubber').positions, mesh(after, 'wiper_rubber').positions),
  )
  const frame = (a: ModelArtifact) => a.instances.filter((i) => i.id.startsWith('frame_'))
  assert.ok(frame(before).length > 0)
  assert.ok(isDeepStrictEqual(frame(before), frame(after)))
  edit.travel('undo')
  assert.ok(isDeepStrictEqual(edit.state.model.artifact.meshes, before.meshes))
  assert.equal(edit.state.source.files.find((f) => f.path === path)!.text, original)

  const legacy = assemble([canopy, wipers])
  t.after(legacy.dispose)
  const reference = contacts(),
    edited = contacts()
  let comparedDefault = false
  for (const preview of [false, true]) {
    let previous: ProjectEvaluation | undefined
    for (const rake of [30, 42, 50])
      for (const [bodyWidth, roofRise, crown] of [
        [1780, 515, 12],
        [1880, 585, 32],
        [2020, 675, 60],
      ]) {
        const values = { ...defaults, rake, bodyWidth, roofRise, crown }
        reference.sample(legacy.evaluate(values, preview).artifact, preview)
        previous = read(reopened.evaluate(values, preview, previous))
        if (!preview && isDeepStrictEqual(values, defaults)) {
          for (const id of ['canopy_body', 'canopy_glass', 'wiper_rubber'])
            assert.ok(isDeepStrictEqual(mesh(previous.artifact, id), mesh(after, id)), id)
          comparedDefault = true
        }
        edited.sample(previous.artifact, preview)
      }
  }
  assert.ok(comparedDefault)
  for (const [variant, probe] of [
    ['reference21', reference],
    ['reopened23', edited],
  ] as const) {
    const result = probe.result()
    t.diagnostic(JSON.stringify({ variant, ...result }))
    assert.equal(result.sections, 684)
    assert.ok(result.worstMm < 1.5)
    assert.ok(result.minOutsideMm > 0)
  }
})
