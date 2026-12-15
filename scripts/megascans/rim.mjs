import assert from 'node:assert/strict'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { Line3, Vector3 } from 'three'

// Texture seams are not cut edges. Weld in metres for topology only,
// then send the distance to the nearest cut back to each original UV.
export function cutWeights(mesh) {
  const positions = mesh.clone()
  for (const k of Object.keys(positions.attributes)) if (k !== 'position') positions.deleteAttribute(k)
  const geo = mergeVertices(positions, 0.00001)
  const v = geo.attributes.position
  const edges = new Map()
  for (let i = 0; i < geo.index.count; i += 3)
    for (let j = 0; j < 3; j++) {
      const a = geo.index.getX(i + j),
        b = geo.index.getX(i + ((j + 1) % 3))
      if (a === b) continue
      const key = Math.min(a, b) * v.count + Math.max(a, b)
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
  const point = (i) => new Vector3().fromBufferAttribute(v, i)
  const cuts = []
  for (const [k, n] of edges)
    if (n === 1) cuts.push(new Line3(point(Math.floor(k / v.count)), point(k % v.count)))
  assert.ok(cuts.length > 0 && cuts.length < 1024)
  mesh.computeBoundingBox()
  const reach = mesh.boundingBox.getSize(new Vector3()).x * 0.118
  const tmp = new Vector3()
  const weights = new Uint8Array(v.count)
  for (let i = 0; i < v.count; i++) {
    const p = point(i)
    let d = reach * reach
    for (const line of cuts) d = Math.min(d, line.closestPointToPoint(p, true, tmp).distanceToSquared(p))
    weights[i] = Math.round((255 * Math.sqrt(d)) / reach)
  }
  const mapped = new Uint8Array(mesh.attributes.position.count)
  for (let k = 0; k < mesh.index.count; k++) mapped[mesh.index.getX(k)] = weights[geo.index.getX(k)]
  return { rim: Buffer.from(mapped).toString('base64'), edges: cuts.length }
}

// Mean linear albedo, not mean sRGB. Preserve hue variations within each
// patch while matching the artist's broad-scale mineral and turf palette.
export function reflectance(rgb) {
  const values = Float64Array.from({ length: 256 }, (_, i) => {
    const x = i / 255
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  })
  const sum = [0, 0, 0]
  for (let k = 0; k < rgb.length; k += 3) for (let c = 0; c < 3; c++) sum[c] += values[rgb[k + c]]
  return sum.map((n) => Number(((3 * n) / rgb.length).toFixed(6)))
}
