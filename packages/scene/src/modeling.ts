import * as T from 'three'
import type { ModelArtifact } from '../../engine/src/modeling/artifact.js'
import { geometry, mesh, pbr, scene } from '../../engine/src/scene/schema.js'
import type { Triangles } from './scene.js'
import { bakeModel, type ModelPlan, type Shape, type Surface } from '../../engine/src/modeling/index.js'

function primitive(shape: Shape): T.BufferGeometry {
  switch (shape.kind) {
    case 'box':
      return new T.BoxGeometry(...shape.size)
    case 'plane':
      return new T.PlaneGeometry(shape.width, shape.height)
    case 'sphere':
      return new T.IcosahedronGeometry(shape.radius, shape.detail)
    case 'polyhedron': {
      const solids = {
        octahedron: T.OctahedronGeometry,
        dodecahedron: T.DodecahedronGeometry,
        icosahedron: T.IcosahedronGeometry,
      }
      return new solids[shape.solid](shape.radius)
    }
    case 'cylinder':
      return new T.CylinderGeometry(shape.topRadius, shape.radius, shape.height, shape.segments)
    case 'disc':
      return shape.innerRadius === 0
        ? new T.CircleGeometry(shape.radius, shape.segments)
        : new T.RingGeometry(shape.innerRadius, shape.radius, shape.segments)
  }
}
export function tessellateShape(shape: Shape): Surface {
  const geometry = primitive(shape)
  const { position, normal, uv } = geometry.attributes
  return { position: position.array, normal: normal.array, uv: uv.array, index: geometry.index?.array }
}

export function modelGeometry(plan: ModelPlan) {
  const mesh = bakeModel(plan, tessellateShape)
  const geometry = new T.BufferGeometry()
  for (const key of ['position', 'normal', 'color', 'uv'] as const)
    geometry.setAttribute(key, new T.BufferAttribute(mesh[key], key === 'uv' ? 2 : 3))
  return geometry
}

/** Project an artifact into external scene3d triangles. A hit on a mesh id and a triangle
 * can be resolved with pickModelFace using the same revision. */
export function modelScene(artifact: ModelArtifact) {
  const data = new Map<string, Triangles>()
  const losses = new Set(artifact.losses)
  const parts = artifact.instances.flatMap(({ id, mesh: local, tint, matrix: m }, i) => {
    const matrix = new T.Matrix4().fromArray([
      ...m.slice(0, 3),
      0,
      ...m.slice(3, 6),
      0,
      ...m.slice(6, 9),
      0,
      ...m.slice(9),
      1,
    ])
    const normals = new T.Matrix3().getNormalMatrix(matrix)
    const reverse = matrix.determinant() < 0
    const n = local.indices.length
    const position = new Float32Array(n * 3),
      normal = new Float32Array(n * 3),
      color = new Float32Array(n * 3)
    const uv = local.uvs ? new Float32Array(n * 2) : undefined
    const v = new T.Vector3()
    for (let j = 0; j < n; j++) {
      const k = local.indices[reverse && j % 3 ? j + (j % 3 === 1 ? 1 : -1) : j]
      v.fromArray(local.positions, k * 3)
        .applyMatrix4(matrix)
        .toArray(position, j * 3)
      v.fromArray(local.normals, k * 3)
        .applyNormalMatrix(normals)
        .toArray(normal, j * 3)
      if (uv && local.uvs) uv.set(local.uvs.subarray(k * 2, k * 2 + 2), j * 2)
      for (let c = 0; c < 3; c++) color[j * 3 + c] = tint[c] * (local.colors?.[k * 4 + c] ?? 1)
      if ((local.colors?.[k * 4 + 3] ?? 1) !== 1) losses.add('scene3d drops per-vertex alpha.')
    }
    const name = 'geometry' + i,
      paint = 'material' + i
    data.set(name, { position, normal, color, uv })
    return [geometry(name), pbr(paint, { vertexColors: true, opacity: tint[3] }), mesh(id, name, paint)]
  })
  return {
    scene: scene(...parts),
    assets: { geometry: data },
    revision: artifact.revision,
    losses: [...losses],
  }
}
