import * as T from 'three/webgpu'
import {
  dot,
  float,
  Fn,
  mix,
  normalize,
  screenUV,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import type { TerrainMesh } from '../engine/adaptive'
import type { Frame } from '../engine/time'

type Field = NonNullable<TerrainMesh['reliefDetail']>
type Scalar = T.Node<'float'>
type V2 = T.Node<'vec2'>

// Integrate visibility and first-bounce sunlight in the coordinates of the
// measured relief, independently of the camera, the triangulation and its LOD.
// Regenerate only on a change to the sun direction or the source survey.
export function terrainLight(survey: T.Texture, shadows: boolean) {
  const heights = new T.DataTexture(null, 1, 1, T.RGFormat)
  heights.minFilter = heights.magFilter = T.LinearFilter
  const source = new T.RenderTarget(1, 1, { depthBuffer: false })
  const result = new T.RenderTarget(1, 1, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  })
  const sun = uniform(new T.Vector3())
  const pitch = uniform(1),
    scale = uniform(1),
    texel = uniform(1)
  const expand = vec2(256 / 257, 1 / 257)
  const normal = (q: V2) => {
    const s = texture(survey, q)
      .level(float(0))
      .rg.sub(128 / 255)
      .mul(255 / 127)
    return normalize(vec3(s.x.mul(scale), dot(s, s).oneMinus().max(0.001).sqrt(), s.y.mul(scale)))
  }

  // A unit step in this map spans one survey cell. Receiver bias and filter
  // width are angles here, so neither changes when the map is resized.
  const direct = Fn(() => {
    const q = screenUV
    const center = texture(heights, q).rg
    const h = dot(center, expand)
    const n = normal(q)
    const l = sun.xz.length().max(0.001)
    const slope = sun.y.div(l)
    const axis = sun.xz.div(l).mul(texel)
    const horizon = float(-1).toVar()
    if (shadows) {
      for (const dist of [
        1, 2, 3, 4, 5.5, 7.5, 10, 13, 17, 22, 29, 38, 50, 65, 85, 110, 144, 188, 246, 320, 418, 546, 712,
      ]) {
        const sample = texture(heights, q.add(axis.mul(dist))).rg
        horizon.assign(horizon.max(dot(sample, expand).sub(h).mul(pitch).sub(0.08).div(dist)))
      }
    }
    const width = slope.mul(slope).add(1).mul(0.009)
    const vis = smoothstep(horizon.sub(width), horizon.add(width), slope)
    return vec4(center, dot(n, sun).saturate().mul(vis), vis)
  })()

  const sky = Fn(() => {
    const q = screenUV
    const center = texture(source.texture, q)
    const h = dot(center.rg, expand)
    const n = normal(q)
    const blocked = float(0).toVar(),
      returned = float(0).toVar()
    const sectors = 8
    for (let i = 0; i < sectors; i++) {
      const a = (2 * Math.PI * i) / sectors
      const dir = vec2(Math.cos(a), Math.sin(a))
      const dx = dir.mul(texel)
      // The lower integration limit is the tangent plane. A planar
      // hillside sees the full sky above its own horizon.
      const across = dot(n.xz, dir)
      const start = across.negate().div(n.y.max(0.02))
      const rim = start.toVar()
      const incoming = float(0).toVar()
      for (const d of [1.5, 3, 6, 12, 24, 48, 96, 192, 384]) {
        const tap = texture(source.texture, q.add(dx.mul(d)))
        const slope = dot(tap.rg, expand).sub(h).mul(pitch).div(d)
        incoming.assign(mix(incoming, tap.b, smoothstep(-0.012, 0.055, slope.sub(rim))))
        rim.assign(rim.max(slope))
      }
      // Integral of dot(N, direction) times cos(elevation) de, with
      // e = atan(t). Weight the visible part of the opposite bank by the
      // incident flux cached in the first pass, never by camera colour.
      const integral = (t: Scalar) => {
        const f = t.mul(t).add(1).reciprocal()
        return across.mul(t.atan().add(t.mul(f))).sub(n.y.mul(f))
      }
      const full = integral(rim).sub(integral(start)).max(0)
      const top = integral(rim.max(0))
        .sub(integral(start.max(0)))
        .max(0)
      blocked.addAssign(top)
      returned.addAssign(full.mul(incoming))
    }
    const available = n.y.mul(0.5).add(0.5)
    return vec4(
      center.a,
      blocked.div(sectors).div(available.max(0.1)).oneMinus().saturate(),
      returned.mul(4 / sectors).saturate(),
      center.b,
    )
  })()
  function quad(node: T.Node<'vec4'>) {
    const mat = new T.MeshBasicNodeMaterial()
    mat.depthTest = mat.depthWrite = mat.toneMapped = false
    mat.fragmentNode = node
    return { mesh: new T.QuadMesh(mat), mat }
  }
  const primary = quad(direct),
    transfer = quad(sky)
  let dirty = false
  return {
    map: result.texture,
    install(field: Field) {
      if (heights.image.data === field.levels) return
      heights.image.data = field.levels
      heights.image.width = heights.image.height = field.side
      heights.needsUpdate = true
      source.setSize(field.side, field.side)
      result.setSize(field.side, field.side)
      texel.value = 1 / field.side
      scale.value = field.scale
      pitch.value = (field.heightRange * field.scale) / field.pitch
      dirty = true
    },
    render(gpu: T.WebGPURenderer, frame: Frame) {
      const [x, y, z] = frame.sun
      if (!dirty && sun.value.x === x && sun.value.y === y && sun.value.z === z) return
      sun.value.set(x, y, z)
      const previous = gpu.getRenderTarget()
      try {
        gpu.setRenderTarget(source)
        primary.mesh.render(gpu)
        gpu.setRenderTarget(result)
        transfer.mesh.render(gpu)
        dirty = false
      } finally {
        gpu.setRenderTarget(previous)
      }
    },
    dispose() {
      heights.dispose()
      source.dispose()
      result.dispose()
      primary.mat.dispose()
      transfer.mat.dispose()
    },
  }
}
