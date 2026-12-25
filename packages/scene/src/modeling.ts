import * as T from 'three'
import {
  bakeModel,
  type ModelPlan,
  type Shape,
  type Surface,
} from '../../../src/engine/modeling/index.js'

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
