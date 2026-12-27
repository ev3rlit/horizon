// Visualize the two saved P4 surfaces. No sampling, surface extraction or device acquisition.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { preview } from '../../../../packages/reference/src/film.js'
import { unit } from '../../../../packages/reference/src/math.js'
import { renderer } from '../../../../packages/reference/src/render.js'
import { defineScene, type SceneInput } from '../../../../packages/reference/src/scene.js'
import type { Solid, XYZ } from '../../../../packages/engine/src/modeling/index.js'

const materials: XYZ[] = [
  [0.025, 0.19, 0.49],
  [0.025, 0.56, 0.7],
  [0.94, 0.62, 0.15],
  [0.97, 0.22, 0.042],
  [0.84, 0.046, 0.025],
  [0.055, 0.084, 0.14],
]

export function surfaceScene(root: string) {
  const vertices: XYZ[] = []
  const triangles: SceneInput['triangles'][number][] = []
  const levels = [0.5, 1.5, 3, 4.5, Infinity]
  for (const [index, spacing] of [0.125, 0.0625].entries()) {
    const dir = join(root, 'p4-volume', 'trial-' + (index + 1))
    const facts = JSON.parse(readFileSync(join(dir, 'facts.json'), 'utf8'))
    const { solid }: { solid: Solid } = JSON.parse(readFileSync(join(dir, 'surface.json'), 'utf8'))
    assert.equal(facts.spacing, spacing)
    assert.deepEqual([solid.vertices.length, solid.faces.length], [facts.vertices, facts.triangles])
    const errors = solid.vertices.map((p) => Math.abs(Math.hypot(...p) - 1))
    assert.equal(Math.max(...errors), facts.error)
    const offset = vertices.length
    for (const [x, y, z] of solid.vertices) vertices.push([x + (index === 0 ? -1.14 : 1.14), y, z])
    for (const {
      vertices: [a, b, c],
    } of solid.faces) {
      const mm = 1000 * Math.max(errors[a], errors[b], errors[c])
      triangles.push({
        indices: [a + offset, b + offset, c + offset],
        material: levels.findIndex((hi) => mm < hi),
      })
    }
  }
  const k = vertices.length
  vertices.push([-40, -1, 40], [40, -1, 40], [40, -1, -40], [-40, -1, -40])
  triangles.push(
    { indices: [k, k + 1, k + 2], material: 5 },
    { indices: [k, k + 2, k + 3], material: 5 },
  )
  return defineScene({
    vertices,
    triangles,
    materials,
    camera: { eye: [0, 2.75, 10.2], target: [0, -0.03, 0], fovY: 13.7 },
    environment: [0, 0, 0],
    lights: [],
  })
}

if (import.meta.main) {
  const [root, destination] = process.argv.slice(2)
  if (!root || !destination) throw Error('surface-04.mts <restored ledger> <new.png>')
  const scene = surfaceScene(root)
  const view = renderer(scene, { width: 2400, height: 1200, seed: 42, mode: 'direct' })
  // Use the CPU reference visibility pass so stochastic illumination cannot hide error bands.
  const { material, normal, depth } = view.diagnostics()
  const [x, y, z] = unit([-0.4, 0.6, 0.7])
  const rgb = new Float64Array(material.rgb.length)
  for (let k = 0; k < rgb.length; k += 3) {
    const id = material.rgb[k]
    const cosine = x * normal.rgb[k] + y * normal.rgb[k + 1] + z * normal.rgb[k + 2]
    const light =
      id === 5
        ? Math.min(1.5, Math.max(0.4, 1.5 - (depth.rgb[k] - 6) * 0.115))
        : 0.4 + 0.58 * Math.max(0, cosine)
    for (let c = 0; c < 3; c++) rgb[k + c] = scene.data.materials[id][c] * light
  }
  writeFileSync(destination, preview({ width: material.width, height: material.height, rgb }), {
    flag: 'wx',
  })
}
