import type { ViewCamera } from '../../../packages/scene/src/camera'
import * as T from 'three/webgpu'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Ground } from '../../../packages/engine/src/adaptive'
import { hash, noise } from '../../../packages/engine/src/field-noise'
import { surfaceAt } from '../../../packages/engine/src/rocks'
import { smooth } from '../../../packages/engine/src/time'
import { pageFrusta } from '../virtual/frusta'
import { turfShadowLayer } from '../contact'

// A water-worn stone is flatter underneath and has chipped shoulders. Three
// different source hulls share the same instanced material and shadow path.
function pebble(band: number) {
  const hull = new T.IcosahedronGeometry(0.5, 1)
  hull.deleteAttribute('uv')
  hull.deleteAttribute('normal')
  const g = mergeVertices(hull)
  hull.dispose()
  const a = g.getAttribute('position')
  const form = (v: number) => Math.sign(v) * Math.abs(v * 2) ** (0.75 + band * 0.075) * 0.5
  for (let i = 0; i < a.count; i++) {
    const u = a.getX(i),
      v = a.getY(i),
      w = a.getZ(i)
    const s = 0.82 + 0.28 * noise(u * 3 + v * 1.7, w * 3 + v * 1.2, 73 + band)
    a.setXYZ(i, s * form(u) + 0.095 * w, s * form(v) * (0.89 + 0.22 * w), s * form(w) - 0.09 * v)
  }
  g.computeVertexNormals()
  return g
}

function band(
  ground: Ground,
  seed: number,
  material: T.NodeMaterial,
  layer: number,
  radius: number,
  pitch: number,
) {
  const count = Math.ceil(((2 * radius) / pitch + 2) ** 2)
  const geometry = pebble(layer)
  const tint = new T.InstancedBufferAttribute(new Float32Array(count * 3), 3)
  geometry.setAttribute('mineral', tint)
  const mesh = new T.InstancedMesh(geometry, material, count)
  // In r187 DynamicDrawUsage would resend the whole capacity on every
  // pass, even when paused. A versioned prefix is shared by both views
  // and by the local contact map.
  mesh.instanceMatrix.setUsage(T.StreamDrawUsage)
  tint.setUsage(T.StreamDrawUsage)
  mesh.count = 0
  mesh.name = 'Swash deposits ' + layer
  mesh.frustumCulled = false
  mesh.castShadow = mesh.receiveShadow = true
  mesh.layers.enable(turfShadowLayer)
  mesh.raycast = () => {}
  // Keep the identities of stones tied to absolute cells, independent
  // of heading, view, skipped frames, and origin rebases. Reuse the
  // unchanged square of cells when advancing across a tile boundary.
  const cells = Math.round(1.7 / pitch),
    span = cells * pitch
  const tiles = new Map<number, { values: Float32Array; bounds: T.Box3 }>()
  const margin = pitch * 2.85 + 0.055
  const matrix = new T.Matrix4(),
    pos = new T.Vector3(),
    q = new T.Quaternion(),
    size = new T.Vector3(),
    r = new T.Euler()
  const bounds = new T.Box3()
  const previous = new T.Matrix4()
  let lastX = Infinity,
    lastZ = Infinity
  function tile(a: number, b: number) {
    const data: number[] = []
    const box = new T.Box3()
    for (let i = a * cells; i < (a + 1) * cells; i++)
      for (let j = b * cells; j < (b + 1) * cells; j++) {
        const f = (k: number) => hash(i, j, seed + layer * 1021 + k * 71)
        const x = pitch * (i + 0.03 + 0.94 * f(0)),
          z = pitch * (j + 0.03 + 0.94 * f(1))
        const h = surfaceAt(ground, x, z)
        if (h < -0.71 || h > 13) continue
        const bands = noise(x * 0.145 + z * 0.09, z * 0.47, seed + 11)
        const pocket = noise(x * 1.08, z * 0.98, seed + 23)
        const high = smooth(0.01, 0.86, h)
        const keep = (0.23 + 0.55 * bands + 0.36 * pocket) * (0.52 + 0.5 * high)
        if (f(2) > keep * (layer === 0 ? 0.66 : 1)) continue
        const length = pitch * (0.53 + 0.75 * f(3) ** 1.6) * (0.81 + 0.19 * high)
        const depth = length * (0.54 + 0.47 * f(4))
        const width = length * (0.24 + 0.49 * f(5))
        const rad = length * 0.39
        const dx = surfaceAt(ground, x + rad, z) - surfaceAt(ground, x - rad, z)
        const dz = surfaceAt(ground, x, z + rad) - surfaceAt(ground, x, z - rad)
        if (Math.abs(dx) + Math.abs(dz) > rad * 1.3) continue
        const y = h + width * (0.04 + 0.22 * f(6))
        pos.set(x, y, z)
        box.expandByPoint(pos)
        q.setFromEuler(
          r.set(
            -Math.atan2(dz, 2 * rad) + (f(7) - 0.5) * 0.48,
            f(8) * 6.283,
            Math.atan2(dx, 2 * rad) + (f(9) - 0.5) * 0.32,
            'ZXY',
          ),
        )
        matrix.compose(pos, q, size.set(length, width, depth))
        const value = 0.39 + 0.61 * f(10) + 1.31 * f(11) ** 6
        const rust = f(12) ** 4
        data.push(
          ...matrix.elements,
          value * (1.03 + rust * 0.54),
          value * (1.03 - rust * 0.13),
          value * (1.09 - rust * 0.48),
        )
      }
    box.expandByScalar(margin + 0.001)
    return { values: Float32Array.from(data), bounds: box }
  }
  function update(
    x: number,
    y: number,
    z: number,
    views: ReturnType<typeof pageFrusta>,
    lens: T.Matrix4,
  ) {
    if (y > radius * 1.25 + 13 || y < -0.9 || Math.abs(x) > 165 || z > 179 || z < -145) {
      lastX = Infinity
      mesh.count = 0
      mesh.visible = false
      return
    }
    const snap = radius / 37
    x = snap * Math.round(x / snap)
    z = snap * Math.round(z / snap)
    if (x === lastX && z === lastZ && previous.equals(lens)) return
    previous.copy(lens)
    lastX = x
    lastZ = z
    let n = 0
    const prev = new Set(tiles.keys())
    const out = mesh.instanceMatrix.array
    for (let a = Math.floor((x - radius) / span); a <= Math.floor((x + radius) / span); a++)
      for (let b = Math.floor((z - radius) / span); b <= Math.floor((z + radius) / span); b++) {
        const key = a * 65536 + b
        prev.delete(key)
        const ax = a * span,
          bz = b * span
        const dx = Math.max(0, ax - x, x - ax - span),
          dz = Math.max(0, bz - z, z - bz - span)
        if (dx * dx + dz * dz > radius * radius) continue
        let chunk = tiles.get(key)
        if (!chunk) {
          bounds.min.set(ax - margin, -0.72 - margin, bz - margin)
          bounds.max.set(ax + span + margin, 13 + margin, bz + span + margin)
          if (!views.intersects(bounds)) continue
          chunk = tile(a, b)
          tiles.set(key, chunk)
        }
        if (!chunk.values.length || !views.intersects(chunk.bounds)) continue
        const values = chunk.values
        for (let j = 0; j < values.length; j += 19) {
          const dx = x - values[j + 12],
            dz = z - values[j + 14]
          const d2 = dx * dx + dz * dz
          if (d2 >= radius * radius) continue
          // The mirror and main view share one list. Keep an apron for a
          // long shadow reaching the beach from an off-camera stone.
          bounds.min.set(values[j + 12] - margin, values[j + 13] - pitch, values[j + 14] - margin)
          bounds.max.set(values[j + 12] + margin, values[j + 13] + pitch, values[j + 14] + margin)
          if (!views.intersects(bounds)) continue
          for (let k = 0; k < 16; k++) out[16 * n + k] = values[j + k]
          const fade = smooth(0.42, 1, d2 / (radius * radius))
          const h = values[j + 5]
          out[16 * n + 13] -= h * 0.92 * fade
          tint.setXYZ(n, values[j + 16], values[j + 17], values[j + 18])
          n++
        }
      }
    for (const key of prev) tiles.delete(key)
    mesh.count = n
    mesh.visible = n > 0
    if (n) {
      for (const attr of [mesh.instanceMatrix, tint]) {
        attr.clearUpdateRanges()
        attr.addUpdateRange(0, n * attr.itemSize)
        attr.needsUpdate = true
      }
    }
  }
  return {
    mesh,
    update,
    dispose() {
      geometry.dispose()
      mesh.dispose()
    },
  }
}
export function shingle(
  parent: T.Group,
  ground: Ground,
  seed: number,
  material: T.NodeMaterial,
  level?: number,
) {
  const views = pageFrusta(level)
  const transform = new T.Matrix4()
  const bands = [
    band(ground, seed, material, 0, 17, 0.245),
    band(ground, seed, material, 1, 7.25, 0.109),
    band(ground, seed, material, 2, 3.75, 0.047),
  ]
  for (const b of bands) parent.add(b.mesh)
  return {
    update(camera: ViewCamera, origin: T.Vector3) {
      views.update(camera, origin)
      transform.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      for (const b of bands) b.update(views.eye.x, views.eye.y, views.eye.z, views, transform)
    },
    get count() {
      return bands.reduce((a, b) => a + b.mesh.count, 0)
    },
    get triangles() {
      return bands.reduce((a, b) => a + (b.mesh.count * b.mesh.geometry.index!.count) / 3, 0)
    },
    dispose() {
      bands.forEach((b) => b.dispose())
      material.dispose()
    },
  }
}
