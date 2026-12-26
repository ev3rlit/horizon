// CPU studies of the same authored meshes. No browser, device or measurement slot is acquired.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  materializeModel,
  openModelSource,
  workshopV3,
  type ModelArtifact,
  type XYZ,
} from '../../packages/engine/src/modeling/index.js'
import { defineScene, type SceneInput } from '../../packages/reference/src/scene'
import { renderer } from '../../packages/reference/src/render'
import { preview } from '../../packages/reference/src/film'
import { revolve } from './engine-shapes'
import { read } from './p3-assets'
import { openPlant, posePlant } from './p4-plant'
import { sphereSource } from './p4-volume'

export function studyScene(kind: 'wind' | 'volume') {
  const vertices: XYZ[] = [],
    materials: XYZ[] = [],
    triangles: SceneInput['triangles'][number][] = []
  function add(artifact: ModelArtifact, dx: number, dy = 0, angle = 0) {
    for (const { mesh, tint, matrix: m } of artifact.instances) {
      const first = vertices.length
      const material = materials.push([tint[0], tint[1], tint[2]]) - 1
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const axis = (k: number) =>
          m[9 + k] +
          mesh.positions[i] * m[k] +
          mesh.positions[i + 1] * m[k + 3] +
          mesh.positions[i + 2] * m[k + 6]
        const x = axis(0),
          z = axis(2)
        vertices.push([
          dx + Math.cos(angle) * x - Math.sin(angle) * z,
          dy + axis(1),
          Math.sin(angle) * x + Math.cos(angle) * z,
        ])
      }
      for (let k = 0; k < mesh.indices.length; k += 3)
        triangles.push({
          material,
          indices: [first + mesh.indices[k], first + mesh.indices[k + 1], first + mesh.indices[k + 2]],
        })
    }
  }
  const wind = kind === 'wind'
  const radius = wind ? 0.61 : 1.13
  const base = revolve(
    'stand',
    [
      [0, -0.17],
      [radius - 0.08, -0.17],
      [radius - 0.08, -0.13],
      [radius, -0.12],
      [radius, -0.028],
      [radius - 0.032, 0],
      [0, 0],
    ],
    64,
  )
  const stand = read(
    materializeModel(
      [{ id: 'stand', solid: base, color: '#d9e0e5', matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] }],
      0,
    ),
  )
  const plant = wind ? openPlant().model : undefined
  for (const [i, op] of ([undefined, 'union', 'difference'] as const).entries()) {
    const dx = (i - 1) * (wind ? 2.05 : 3)
    add(stand, dx)
    if (plant) add(posePlant(plant, i).artifact, dx)
    else {
      const sphere = read(openModelSource(sphereSource(0.125, op), workshopV3))
      add(
        read(
          materializeModel(
            sphere.parts.map((p) => ({ ...p, color: ['#5999c9', '#3faaa2', '#f18545'][i] })),
            0,
          ),
        ),
        dx - (i === 1 ? 0.5 : 0),
        1,
        i === 2 ? 0.98 : 0,
      )
    }
  }
  const k = vertices.length
  vertices.push([-80, -0.17, 80], [80, -0.17, 80], [80, -0.17, -80], [-80, -0.17, -80])
  const material = materials.push([0.1, 0.147, 0.2]) - 1
  triangles.push({ indices: [k, k + 1, k + 2], material }, { indices: [k, k + 2, k + 3], material })
  return defineScene({
    vertices,
    materials,
    triangles,
    camera: {
      eye: wind ? [0.22, 3.8, 10.9] : [0.1, 5.2, 15.9],
      target: wind ? [0.22, 0.95, 0] : [0.1, 0.87, 0],
      fovY: 17.5,
    },
    environment: [0.28, 0.33, 0.42],
    lights: [{ corner: [-4.5, 7, 2], u: [4, 0, 0], v: [0, 0, 3], radiance: [30, 27, 23] }],
  })
}
if (import.meta.main) {
  const [dir, subject, samples = '12'] = process.argv.slice(2)
  if (!dir || !['wind', 'volume'].includes(subject))
    throw Error('studies.ts <directory> wind|volume [spp]')
  const scene = studyScene(subject as 'wind' | 'volume')
  const camera = renderer(scene, { width: 1080, height: 480, seed: 42, mode: 'direct' })
  camera.accumulate(Number(samples))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, subject + '.png'), preview(camera.film.image()))
  console.log(subject, scene.faces.length, camera.film.audit())
}
