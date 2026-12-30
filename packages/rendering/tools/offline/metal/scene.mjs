// Optional Node host. Packing a frozen observation is independent of a Metal device.
import { dataOf, linkFrame } from '../../../src/offline/frame.ts'
import { prepareGeometry } from '../../../src/offline/geometry.ts'
import { writePlane, queryMetal } from './host.mjs'

/** The very same displaced world feeds the scalar oracle and native geometry.
 * This adapter is double-sided. A request for material coverage cannot be
 * answered by a nearest opaque triangle without continuing traversal. */
export function nativeGeometry(frame, { api, coverage = 'geometry' }) {
  if (api !== 'metal' || coverage !== 'geometry')
    throw Object.assign(new Error('Unsupported native query: ' + api + '/' + coverage), {
      code: 'trace.capability',
    })
  const { scene } = dataOf(frame)
  const geo = prepareGeometry(scene.world, linkFrame(frame).geometry)
  const prepare = () => {
    const coords = new Float32Array(geo.triangles * 9)
    const packed = new Float32Array(geo.triangles * 8)
    const ids = new Uint32Array(geo.triangles),
      faces = new Uint32Array(geo.triangles)
    let n = 0
    for (const face of geo.faces(() => true)) {
      coords.set(face.a, n * 9)
      coords.set(face.b, n * 9 + 3)
      coords.set(face.c, n * 9 + 6)
      writePlane(packed, n, face.normal, face.a)
      ids[n] = face.instance
      faces[n] = face.triangle
      n++
    }
    const vertices = coords.subarray(0, n * 9),
      planes = packed.subarray(0, n * 8)
    return {
      vertices,
      planes,
      ids: ids.subarray(0, n),
      faces: faces.subarray(0, n),
      query: (rays) => queryMetal({ geometry: { vertices, planes }, rays }),
    }
  }
  return { api, coverage, sourceKey: frame.sourceKey, viewKey: frame.viewKey, geometry: geo, prepare }
}
