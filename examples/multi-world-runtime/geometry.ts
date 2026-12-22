import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

export type Point = [number, number, number]
export const tau = Math.PI * 2
export const clamp = (n: number) => Math.max(0, Math.min(1, n))
export const smooth = (n: number) => {
  const v = clamp(n)
  return v * v * (3 - 2 * v)
}
export function random(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

/** Bake the separate facets of a rigid part into one vertex-coloured mesh.
 * Only joints and cloth are animated at runtime. */
export class Facets {
  private parts: T.BufferGeometry[] = []
  add(
    source: T.BufferGeometry,
    color: string,
    at: Point,
    rotation: Point = [0, 0, 0],
    scale: Point = [1, 1, 1],
  ) {
    const part = source.index ? source.toNonIndexed() : source
    part.scale(...scale)
    part.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(...rotation)))
    part.translate(...at)
    part.computeVertexNormals()
    const count = part.getAttribute('position').count
    const tint = new T.Color(color)
    const rgb = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) tint.toArray(rgb, i * 3)
    part.setAttribute('color', new T.BufferAttribute(rgb, 3))
    if (!part.getAttribute('uv'))
      part.setAttribute('uv', new T.BufferAttribute(new Float32Array(count * 2), 2))
    this.parts.push(part)
    return this
  }
  box(color: string, at: Point, size: Point, rot?: Point, round = 0) {
    return this.add(
      round ? new RoundedBoxGeometry(...size, 1, round) : new T.BoxGeometry(...size),
      color,
      at,
      rot,
    )
  }
  gem(color: string, at: Point, scale: Point, detail = 0, rot?: Point) {
    return this.add(new T.IcosahedronGeometry(1, detail), color, at, rot, scale)
  }
  tube(
    color: string,
    at: Point,
    top: number,
    base: number,
    length: number,
    sides = 10,
    rot?: Point,
    scale?: Point,
  ) {
    return this.add(new T.CylinderGeometry(top, base, length, sides), color, at, rot, scale)
  }
  rod(color: string, a: Point, b: Point, width: number, tip = width, sides = 8) {
    const vec = new T.Vector3(...b).sub(new T.Vector3(...a))
    const mid = new T.Vector3(...a).addScaledVector(vec, 0.5)
    const part = new T.CylinderGeometry(tip, width, vec.length(), sides)
    part.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), vec.normalize()))
    return this.add(part, color, [mid.x, mid.y, mid.z])
  }
  plate(color: string, shape: [number, number][], depth: number, at: Point, rot?: Point) {
    const polygon = new T.Shape(shape.map(([x, y]) => new T.Vector2(x, y)))
    const geometry = new T.ExtrudeGeometry(polygon, { depth, bevelEnabled: false, steps: 1 })
    return this.add(geometry, color, at, rot)
  }
  build() {
    const geometry = mergeGeometries(this.parts)
    for (const part of this.parts) part.dispose()
    this.parts = []
    geometry.computeBoundingSphere()
    return geometry
  }
}

export function textile() {
  const size = 64,
    bytes = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const grain = (x + y) % 4 < 2 ? 10 : 0
      const v = Math.round(215 + grain + 15 * Math.cos((2 * tau * x) / size))
      bytes.set([v, v, v, 255], (y * size + x) * 4)
    }
  const map = new T.DataTexture(bytes, size, size)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.colorSpace = T.SRGBColorSpace
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}
