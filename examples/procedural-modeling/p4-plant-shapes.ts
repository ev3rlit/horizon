import type { ModelAssets, SculptBrush, Solid, XYZ } from '../../packages/engine/src/modeling/index.js'
import { revolve } from './engine-shapes.js'

/** The ring labels come from the profile, including the two cap centres at indices 0 and 18. */
export function plantShapes(): NonNullable<ModelAssets['shapes']> {
  const base = revolve(
    'stem',
    [[0, 0], ...Array.from({ length: 17 }, (_, i) => [0.125, i / 8] as const), [0, 2]],
    16,
  )
  const stem = { ...base, faces: base.faces.map((f) => ({ ...f, material: 'bark', role: 'stem' })) }
  const leaf: Solid = {
    vertices: [
      [0.125, 1.5, 0],
      [0.625, 1.25, 0],
      [1.125, 1.5, 0],
      [0.625, 1.75, 0],
    ],
    vertexKeys: ['a', 'b', 'c', 'd'].map((name) => ['leaf', 'vertex', name]),
    faces: [
      {
        key: ['leaf', 'face', 'abc'],
        vertices: [0, 1, 2],
        uv: [
          [0, 0.5],
          [0.5, 1],
          [1, 0.5],
        ],
        material: 'leaf',
        role: 'blade',
      },
      {
        key: ['leaf', 'face', 'acd'],
        vertices: [0, 2, 3],
        uv: [
          [0, 0.5],
          [1, 0.5],
          [0.5, 0],
        ],
        material: 'leaf',
        role: 'blade',
      },
    ],
  }
  return {
    stemShape: {
      version: '1',
      space: 'local',
      unit: 'm',
      usage: 'solid',
      solid: stem,
      color: '#709944',
      attachments: { leaf: ['stem', 'vertex', '13', '0'], fruit: ['stem', 'vertex', '18', '0'] },
    },
    leafShape: {
      version: '1',
      space: 'local',
      unit: 'm',
      usage: 'surface',
      solid: leaf,
      color: '#9ddd42',
      attachments: { stem: ['leaf', 'vertex', 'a'] },
    },
  }
}

export function stemBrush(delta: XYZ = [0.04, 0, 0]): SculptBrush {
  const keys = Array.from({ length: 5 * 16 }, (_, i) => [
    'stem',
    'vertex',
    String(3 + Math.floor(i / 16)),
    String(i % 16),
  ])
  return {
    id: 'sculpted',
    input: 'stem',
    keys,
    center: [0.125, 0.5, 0],
    radius: 0.25,
    delta,
    falloff: 'quadratic',
  }
}
