import assert from 'node:assert/strict'
import test from 'node:test'
import { corridor, corridorParts, styledCrate } from '../examples/procedural-modeling/corridor.js'
import { industrialCrate } from '../examples/procedural-modeling/crate.js'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring.js'
import { value } from './support/operation.js'
import { deriveTangents } from '../packages/rendering/src/host'

test('P2-A/D: both region orders produce the same coherent floor, style, placements and priority decisions', () => {
  const runs = [42, 43].map((seed) => {
    const opts = { seed, budget: 'high', pose: 0 } as const
    const whole = corridor(opts)
    for (const layout of ['left-first', 'right-first'] as const) {
      const result = corridor({ ...opts, layout })
      assert.deepEqual(result.sites, whole.sites)
      assert.deepEqual(result.source, whole.source)
      assert.deepEqual(result.artifact, whole.artifact)
    }
    const low = corridor({ ...opts, budget: 'low' })
    assert.deepEqual(
      whole.sites.map((d) => d.reason),
      ['selected', 'outside', 'selected', 'selected', 'spacing', 'selected', 'forbidden', 'selected'],
    )
    assert.deepEqual(whole.sites[4].blockedBy, whole.sites[3].site.key)
    assert.equal(whole.sites[4].distance, 0.25)
    assert.deepEqual(
      low.sites.filter((s) => s.mark).map((s) => s.part),
      ['m0', 'm2'],
    )
    assert.deepEqual(
      low.sites.filter((s) => s.reason === 'budget').map((s) => s.part),
      ['m3', 'm5', 'm7'],
    )
    assert.equal(low.parts.length, 32)
    assert.deepEqual(whole.parts.slice(0, 32), low.parts)
    const heads = whole.parts.slice(32)
    assert.equal(heads.length, 5)
    assert.equal(new Set(heads.map((p) => p.solid)).size, 1)
    const placed = whole.sites.filter((s) => s.reason === 'selected')
    for (const [i, h] of heads.entries()) {
      const { site } = placed[i]
      assert.deepEqual(h.matrix.slice(9), [site.x, 2.01, site.z])
      assert.deepEqual(h.placements, [[JSON.stringify(site.key)]])
      for (const other of placed.slice(i + 1))
        assert.ok(Math.hypot(site.x - other.site.x, site.z - other.site.z) >= 0.5)
    }
    for (const format of ['json', 'yaml'] as const) {
      const written = value(declarationWriter(format)(whole.source))
      assert.deepEqual(corridorParts(value(declarationSource(written, format).read())), whole.parts)
    }
    return whole.sites
  })
  for (const [i, a] of runs[0].entries()) {
    const b = runs[1][i]
    assert.deepEqual(a.site.key, b.site.key)
    if (i === 1 || i === 6) assert.deepEqual(a, b)
    else {
      assert.notEqual(a.variant, b.variant)
      assert.equal(a.site.x === b.site.x, i === 3 || i === 4)
      assert.equal(a.site.z === b.site.z, i === 3 || i === 4)
    }
  }
})

test('B03: composing the room and optional heads agrees with re-evaluating the saved whole', () => {
  for (const seed of [42, 43])
    for (const pose of [0, 1] as const)
      for (const budget of ['low', 'high'] as const) {
        const { source, parts, collision } = corridor({ seed, pose, budget })
        const reopened = corridorParts(structuredClone(source))
        assert.deepEqual(parts, reopened)
        assert.equal(new Set(parts.map((p) => p.solid)).size, budget === 'low' ? 3 : 4)
        for (const [i, floor] of collision.parts.entries()) {
          assert.equal(floor.solid, parts[i].solid)
          assert.equal(parts[i].id, 'm' + i)
        }
      }
})

test('P2-C: the P1 casing and placement stay put while wall and lid have distinct UVs and tangents', () => {
  const { parts, artifact } = styledCrate()
  const original = industrialCrate(10)
  assert.deepEqual(parts.slice(1), original.slice(1))
  assert.equal(parts[0].role, 'mechanical-part')
  assert.deepEqual(parts[0].solid.vertices, original[0].solid.vertices)
  assert.deepEqual(
    parts[0].solid.faces.map((f) => f.vertices),
    original[0].solid.faces.map((f) => f.vertices),
  )
  for (const [material, n, uv, t] of [
    ['paint', [0, 1, 0], [0.96, 1 / 15], [1, 0, 0, -1]],
    ['metal', [1, 0, 0], [0, 0.5], [0, 0, -1, -1]],
  ] as const) {
    const { mesh } = artifact.instances.find((d) => d.part === 'port' && d.material === material)!
    const k = mesh.vertices.findIndex((_, i) =>
      [4.6, 2.5, 2.6].every(
        (p, j) => Math.abs(mesh.positions[i * 3 + j] - p) < 1e-6 && mesh.normals[i * 3 + j] === n[j],
      ),
    )
    assert.ok(k >= 0)
    uv.forEach((x, j) => assert.ok(Math.abs(mesh.uvs![2 * k + j] - x) < 1e-6))
    const tangents = deriveTangents(mesh)
    t.forEach((x, j) => assert.ok(Math.abs(tangents[4 * k + j] - x) < 1e-6))
  }
})
