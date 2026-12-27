import assert from 'node:assert/strict'
import test from 'node:test'
import {
  openModelSession,
  workshopV3,
  type SolidPart,
} from '../../../packages/engine/src/modeling/index.js'
import { catalog, firstSeries, names, fromRecipe, recipeFor, type Name } from './catalog.js'
import { openProject, unwrap } from './project.js'
import { snapshot } from './export.js'
import { verifyGlb } from '../p3-glb.js'
import type { V } from './kit.js'

// JSON encodes -0 as 0. Compare every number exactly in that representation and reject non-finite inputs.
function encoded(value: unknown) {
  return JSON.stringify(value, (_k, v) => {
    if (typeof v === 'number') assert.ok(Number.isFinite(v))
    return v
  })
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, a + ' != ' + b)
function at(part: SolidPart, p: V = [0, 0, 0]): V {
  const m = part.matrix
  const axis = (i: number) => m[9 + i] + m[i] * p[0] + m[i + 3] * p[1] + m[i + 6] * p[2]
  return [axis(0), axis(1), axis(2)]
}
function equal(p: V, q: V) {
  p.forEach((v, i) => near(v, q[i]))
}

function dimensions(id: Name, v: number, parts: readonly SolidPart[]) {
  const find = (name: string) => {
    const p = parts.find((p) => p.id === name)
    assert.ok(p, name)
    return p
  }
  const point = (name: string) => at(find(name))
  const xs = (name: string) => find(name).solid.vertices.map((p) => at(find(name), p)[0])
  let floor = Infinity
  for (const part of parts) for (const p of part.solid.vertices) floor = Math.min(floor, at(part, p)[1])
  near(floor, 0)
  switch (id) {
    case 'lighthouse':
      near(point('balcony')[1], v)
      near(point('railPost0')[1], v + 0.18)
      near(point('lantern')[1], v + 0.875)
      near(point('roof')[1], v + 1.96)
      near(point('spire')[1], v + 2.75)
      break
    case 'seaplane':
      near(Math.min(...xs('wingLeft')), -v / 2)
      near(Math.max(...xs('wingRight')), v / 2)
      for (const sign of [-1, 1]) {
        const side = sign > 0 ? 'Right' : 'Left'
        const strut = find('strut' + side)
        equal(at(strut), [sign * 0.52, 1.45, 0.72])
        equal(at(strut, [0, 1, 0]), [sign * v * 0.32, 2.79, 0.9])
        equal(point('wing' + side), [(sign * v) / 4, 2.83, 0.3])
      }
      break
    case 'camera':
      for (const lens of ['finder', 'taking']) {
        const front = find(lens + 'Glass')
        equal(at(front), [0, (lens === 'finder' ? 1.435 : 0.565) * 0.065, 0.926 * 0.065 + v / 1000])
        near(front.matrix[3], 0)
        near(front.matrix[4], 0)
        assert.ok(front.matrix[5] > 0)
      }
      break
    case 'lamp': {
      const [x, y] = point('pivot')
      equal(point('elbow'), [x - 0.384 * Math.sin(v), y + 0.384 * Math.cos(v), 0])
      const [ex, ey] = point('elbow')
      equal(point('wrist'), [ex + 1.62 * 0.24, ey + 0.56 * 0.24, 0])
      equal(point('shade'), point('wrist'))
      for (const arm of ['lower', 'upper']) {
        const spring = find(arm + 'Spring')
        for (const i of [0, 1]) {
          const ring = i ? spring.solid.vertices.slice(-8) : spring.solid.vertices.slice(0, 8)
          const mean = (k: number) => ring.reduce((sum, p) => sum + at(spring, p)[k], 0) / ring.length
          const [x, y] = point(arm + 'Post' + i)
          equal([mean(0), mean(1), mean(2)], [x, y, 0.093 * 0.24])
        }
      }
      break
    }
    case 'kettle':
      near(Math.max(...xs('body')) - Math.min(...xs('body')), v)
      equal(point('spout'), [0.44 * v, 0.069, 0])
      equal(point('handle'), point('hingeLeft'))
      equal(at(find('handle'), [0.2, 0, 0]), point('hingeRight'))
      near(point('hingeRight')[0], 0.41 * v)
      break
    case 'cactus':
      assert.equal(parts.filter((p) => /^branch\d+$/.test(p.id)).length, v)
      for (let i = 0; i < v; i++) {
        const arm = find('branch' + i)
        const [x, y, z] = at(arm)
        near(x, 0)
        near(z, 0)
        assert.ok(y > 0.15 && y < 0.361)
        // The last 16 sectors form the end ring of the tube.
        const ring = arm.solid.vertices.slice(-16)
        const mean = (k: number) => ring.reduce((sum, p) => sum + at(arm, p)[k], 0) / ring.length
        equal([mean(0), mean(1), mean(2)], point('branch' + i + 'Tip'))
      }
  }
}

const stable = {
  lighthouse: 'door',
  seaplane: 'fuselage',
  camera: 'body',
  lamp: 'base',
  kettle: 'knob',
  cactus: 'pot',
  car: 'body',
  robot: 'torso',
  interior: undefined,
  tree: 'trunk',
  fox: 'body',
}
for (const id of names) {
  test(
    id + ' preserves its anchors, source IDs and editable placements through both deliveries',
    async () => {
      const spec = catalog[id]
      const recipe = JSON.parse(JSON.stringify(recipeFor(id)))
      const base = fromRecipe(recipe)
      const original = openProject(base)
      for (const value of [spec.initial, spec.edited]) {
        const doc = JSON.parse(JSON.stringify(fromRecipe({ ...recipe, value })))
        const { model, artifact } = openProject(doc)
        dimensions(id, value, model.parts)
        if (id !== 'lighthouse' && id !== 'seaplane' && id !== 'cactus')
          assert.equal(
            encoded(doc.assets),
            encoded(base.assets),
            'placements and brushes preserve all input solids',
          )
        const lookup = new Map(model.parts.map((p) => [p.id, p]))
        assert.equal(lookup.size, model.parts.length)
        for (const p of original.model.parts) {
          assert.ok(lookup.has(p.id))
          if (id === 'cactus' || id === 'tree' || p.id === stable[id])
            assert.equal(encoded(lookup.get(p.id)), encoded(p), p.id)
        }
        const fixed = stable[id]
        if (fixed) assert.ok(lookup.has(fixed))
        if (value === spec.initial)
          assert.equal(encoded(artifact), encoded(original.artifact), 'reopened display')
        else if (id === 'fox') {
          const positions = (a: typeof artifact) =>
            a.instances.find((p) => p.part === 'tailTip')!.mesh.positions
          assert.notDeepEqual(positions(artifact), positions(original.artifact))
        } else
          assert.notDeepEqual(
            artifact.instances.map((i) => i.matrix),
            original.artifact.instances.map((i) => i.matrix),
          )
        const src = snapshot(model, artifact)
        const verified = await verifyGlb(src, src.file.bytes, src.file.report)
        assert.equal(verified.placements, model.parts.length)
        assert.ok(verified.maxError <= 1e-5)
      }
      const session = unwrap(
        openModelSession(JSON.parse(JSON.stringify(base.source)), workshopV3, 0, base.assets),
      )
      try {
        const part = session.read().parts[0]
        const [x, y, z] = at(part)
        const move = {
          document: id,
          revision: 0,
          call: part.id,
          field: 'position',
          value: [x, y + 0.01, z],
        }
        equal(at(unwrap(session.edit(move)).parts[0]), [x, y + 0.01, z])
        assert.equal(session.edit(move).ok, false)
        assert.equal(encoded(unwrap(session.undo(1)).parts), encoded(original.model.parts), 'undo')
      } finally {
        session.dispose()
      }
      assert.throws(() => fromRecipe({ ...recipe, value: -1 }))
      assert.throws(() => fromRecipe({ ...recipe, unit: 'wrong' }))
    },
  )
}
// The five second-series studies check their own ranges and assembly constraints in per-model tests.
const ranges: Record<(typeof firstSeries)[number], readonly [number, number, number]> = {
  lighthouse: [5, 9, 8],
  seaplane: [8, 13, 8],
  camera: [0, 16.25, 8],
  lamp: [0.22, 0.82, 12],
  kettle: [0.18, 0.3, 12],
  cactus: [0, 4, 4],
}
for (const id of firstSeries) {
  test(id + ' accepts both endpoints and intermediate inputs and rejects out-of-range edits', () => {
    const [min, max, steps] = ranges[id]
    for (let i = 0; i <= steps; i++) {
      const value = i === steps ? max : min + ((max - min) * i) / steps
      try {
        const doc = fromRecipe(recipeFor(id, value))
        const { artifact, model } = openProject(doc)
        dimensions(id, value, model.parts)
        assert.deepEqual(
          artifact.instances.map((part) => part.part),
          doc.source.outputs,
        )
        assert.ok(artifact.meshes.length < artifact.instances.length)
        assert.deepEqual(artifact.losses, [])
      } catch (cause) {
        throw Error(id + ' ' + value + ' ' + String(cause), { cause })
      }
    }
    for (const v of [min - 0.001, max + 0.001, NaN, Infinity]) assert.throws(() => catalog[id].make(v))
    if (id === 'cactus') assert.throws(() => catalog[id].make(1.5))
  })
}
