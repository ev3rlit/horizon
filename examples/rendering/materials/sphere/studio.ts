import * as T from 'three/webgpu'
import {
  abs,
  cos,
  dot,
  exp,
  float,
  floor,
  fract,
  max,
  mix,
  normalGeometry,
  normalize,
  positionGeometry,
  positionWorld,
  pow,
  sign,
  smoothstep,
  texture,
  transformNormalToView,
  uniform,
  vec2,
  vec3,
} from 'three/tsl'
import { materialDetailWindow, type MaterialTransfer } from '@everlight/rendering/material'
import type { SphereMaps, SphereDetail, DetailWindow } from './bake'

export const lighting = {
  studio: { angle: -43, elevation: 37, power: 2.8, ambient: 0.76, warmth: 0.08, exposure: -0.32 },
  side: { angle: 77, elevation: 17, power: 5.1, ambient: 0.48, warmth: 0.63, exposure: 0.12 },
  overcast: { angle: -21, elevation: 62, power: 0.94, ambient: 1.55, warmth: -0.37, exposure: 0 },
}
export const studioDefaults = {
  ...lighting.studio,
  scale: 1,
  normal: 1,
  relief: 1,
  zoom: 1,
  spin: false,
}
export type StudioSettings = typeof studioDefaults
const rad = Math.PI / 180

// HDR radiance from an overhead scrim, two softboxes and a strip along the rear wall.
// The engine supplies linear surface properties. The environment only lights them.
function radiance() {
  const w = 512,
    h = 256
  const values = new Uint16Array(w * h * 4)
  const soft = (x: number, edge: number) => T.MathUtils.smoothstep(x, -edge, edge)
  for (let j = 0; j < h; j++) {
    const v = ((j + 0.5) / h - 0.5) * Math.PI
    for (let i = 0; i < w; i++) {
      const u = ((i + 0.5) / w - 0.5) * Math.PI * 2
      const box = (az: number, el: number, width: number, height: number) => {
        const d = Math.acos(Math.cos(u - az))
        return soft(width - d, 0.035) * soft(height - Math.abs(v - el), 0.038)
      }
      const base = 0.055 + 0.28 * soft(v + 0.07, 0.26) + 0.19 * Math.max(0, -Math.sin(v))
      const key = box(2.28, 0.62, 0.53, 0.38) * 4.5 + box(1.75, 1.22, 1.45, 0.16) * 1.85
      const rim = box(-0.42, 0.38, 0.26, 0.86) * 5.8 + box(-2.16, 0.42, 0.21, 0.76) * 2.5
      const a = (j * w + i) * 4
      for (let k = 0; k < 3; k++)
        values[a + k] = T.DataUtils.toHalfFloat(
          base + key * (1.06 - k * 0.055) + rim * (0.79 + 0.12 * k),
        )
      values[a + 3] = T.DataUtils.toHalfFloat(1)
    }
  }
  const sky = new T.DataTexture(values, w, h, T.RGBAFormat, T.HalfFloatType)
  sky.mapping = T.EquirectangularReflectionMapping
  sky.colorSpace = T.LinearSRGBColorSpace
  sky.needsUpdate = true
  return sky
}
function image(srgb = false) {
  const t = new T.DataTexture(new Uint8Array(4), 1, 1)
  t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace
  t.wrapS = t.wrapT = T.MirroredRepeatWrapping
  t.generateMipmaps = true
  t.minFilter = T.LinearMipMapLinearFilter
  t.magFilter = T.LinearFilter
  t.anisotropy = 8
  return t
}
function shadedSurface(maps: SphereMaps, optics?: MaterialTransfer, detail?: SphereDetail) {
  const textures = { color: image(true), normal: image(), orm: image(), height: image() }
  const precise = detail
    ? { color: image(true), normal: image(), orm: image(), height: image() }
    : undefined
  if (precise && detail)
    for (const k of Object.keys(precise) as (keyof typeof precise)[]) {
      const t = precise[k]
      t.wrapS = t.wrapT = T.ClampToEdgeWrapping
      t.image = { data: detail.maps[k], width: detail.maps.size, height: detail.maps.size }
      t.needsUpdate = true
    }
  const binding = JSON.stringify([maps.size, maps.extentM, optics])
  function upload(next: SphereMaps) {
    for (const key of Object.keys(textures) as (keyof typeof textures)[]) {
      const texture = textures[key]
      texture.image = { data: next[key], width: next.size, height: next.size }
      texture.needsUpdate = true
    }
    let side: T.Side = T.FrontSide
    for (let i = 3; i < next.color.length; i += 4)
      if (next.color[i] < 108) {
        side = T.DoubleSide
        break
      }
    if (surface.side !== side) {
      surface.side = side
      surface.needsUpdate = true
    }
    maps = next
  }
  const surface = new T.MeshPhysicalNodeMaterial()
  const scale = uniform(1),
    normalGain = uniform(1),
    depth = uniform(0)
  // Project on all three object-space planes. Weight by the undeformed normal so the
  // blend is independent of camera rotation, illumination and the displacement itself.
  const n = normalize(normalGeometry)
  const sharp = pow(abs(n), vec3(7))
  const weight = sharp.div(dot(sharp, vec3(1)))
  const [sx, sy] = maps.extentM,
    side = Math.min(sx, sy)
  const coord = (u: typeof n.x, v: typeof n.y) =>
    vec2(u, v.negate())
      .mul(vec2(side / sx, side / sy))
      .mul(scale)
      .mul(0.5)
      .add(0.5)
  const pos = positionGeometry
  const px = coord(pos.z.negate(), pos.y),
    py = coord(pos.x, pos.z.negate()),
    pz = coord(pos.x, pos.y)
  function lookup(key: keyof typeof textures, uv: typeof px) {
    const coarse = texture(textures[key], uv)
    if (!precise || !detail) return coarse
    // All three projections use the same mirrored chart. A smooth overlap rejects
    // the edge of the patch, where a local mip chain has no neighbours.
    const { resolution, region } = detail.window
    const chart = abs(fract(uv.mul(0.5).add(0.5)).mul(2).sub(1))
    const local = chart.mul(resolution).sub(vec2(region.x, region.y)).div(region.width)
    const d = abs(local.sub(0.5))
    const alpha = smoothstep(0, 0.1, float(0.5).sub(max(d.x, d.y)))
    const sample = texture(precise[key], local)
    if (key === 'height') {
      const span = maps.rangeM[1] - maps.rangeM[0]
      if (span < 1e-12) return coarse
      const [lo, hi] = detail.maps.rangeM
      return mix(coarse, sample.mul((hi - lo) / span).add((lo - maps.rangeM[0]) / span), alpha)
    }
    return mix(coarse, sample, alpha)
  }
  function triplanar(key: keyof typeof textures) {
    return lookup(key, px)
      .mul(weight.x)
      .add(lookup(key, py).mul(weight.y))
      .add(lookup(key, pz).mul(weight.z))
  }
  const base = triplanar('color')
  const packed = triplanar('orm')
  const height = triplanar('height').r
  surface.positionNode = positionGeometry.add(n.mul(height.sub(0.5).mul(depth)))
  surface.colorNode = base.rgb
  surface.opacityNode = base.a
  surface.alphaTest = 0.42
  upload(maps)
  surface.roughnessNode = packed.g
  surface.metalnessNode = packed.b
  surface.aoNode = packed.r
  // Convert each tangent slope to the same basis before blending. Reflected repeats
  // also reflect the two slope components. Remove the radial component of the sum.
  function slope(uv: typeof px) {
    const sample = lookup('normal', uv).xyz.mul(2).sub(1)
    const orientation = sign(cos(floor(uv).mul(Math.PI)))
    return sample.xy.div(max(sample.z, float(0.13))).mul(orientation)
  }
  const a = slope(px),
    b = slope(py),
    c = slope(pz)
  const gradient = vec3(0, a.y, a.x.negate())
    .mul(weight.x)
    .add(vec3(b.x, 0, b.y.negate()).mul(weight.y))
    .add(vec3(c.xy, 0).mul(weight.z))
  const tangent = gradient.sub(n.mul(dot(gradient, n)))
  surface.normalNode = normalize(transformNormalToView(normalize(n.add(tangent.mul(normalGain)))))
  // The specimen has a spherical outer boundary. Region stacks and wavelength
  // measurements remain available in the graph's optical probe.
  const medium = optics?.regions.find((r) => !r.material.extinction)?.material
  if (medium) {
    surface.ior = Math.min(2.333, Math.max(1, medium.ior[1]))
    const haze = medium.scatteringPerM?.[1] ?? 0
    surface.transmission = 0.94 / (1 + 0.002 * haze)
    surface.thickness = 1.24
    surface.attenuationDistance = 1.5
    const absorb = medium.absorptionPerM ?? [0, 0, 0]
    surface.attenuationColor.setRGB(
      ...(absorb.map((x) => Math.exp(-x * side * 0.2)) as [number, number, number]),
    )
  }
  const coat = optics?.layers.find((l) => l.kind === 'coat')
  if (coat) {
    surface.clearcoat = coat.weight
    surface.clearcoatRoughness = coat.roughness
  }
  const film = optics?.regions[0]?.material.film
  if (film) {
    surface.iridescence = 0.75
    surface.iridescenceIOR = film.ior
    surface.iridescenceThicknessRange = [film.thicknessNm, film.thicknessNm]
  }
  return {
    surface,
    update(next: SphereMaps, nextOptics?: MaterialTransfer, nextDetail?: SphereDetail) {
      if (detail !== nextDetail || (detail && next !== maps)) return false
      if (JSON.stringify([next.size, next.extentM, nextOptics]) !== binding) return false
      upload(next)
      return true
    },
    configure(state: StudioSettings) {
      scale.value = state.scale
      normalGain.value = state.normal
      depth.value =
        Math.min(0.095, ((2 * (maps.rangeM[1] - maps.rangeM[0])) / side) * state.scale) * state.relief
    },
    close() {
      surface.dispose()
      for (const t of Object.values(textures)) t.dispose()
      if (precise) for (const t of Object.values(precise)) t.dispose()
    },
  }
}

function sweep() {
  const shadow = uniform(new T.Vector2(0.27, -0.24))
  const floor = new T.MeshBasicNodeMaterial()
  const p = positionWorld.xz
  const offset = p.sub(shadow)
  const edge = p.mul(vec2(0.33, 0.076)).length()
  const room = mix(vec3(0.144, 0.153, 0.17), vec3(0.022, 0.025, 0.036), smoothstep(0.07, 1.18, edge))
  const contact = exp(p.dot(p).mul(-5.4)).mul(0.82)
  const penumbra = exp(offset.dot(offset).mul(-1.06)).mul(0.56)
  floor.colorNode = room.mul(contact.oneMinus()).mul(penumbra.oneMinus())
  const mesh = new T.Mesh(new T.PlaneGeometry(220, 220), floor)
  mesh.rotation.x = -Math.PI / 2
  return {
    mesh,
    shadow,
    close() {
      floor.dispose()
      mesh.geometry.dispose()
    },
  }
}

/** A demand-driven material specimen with a common WebGPU / WebGL 2 lighting graph. */
export async function openStudio(canvas: HTMLCanvasElement, forceWebGL = false) {
  const renderer = new T.WebGPURenderer({ canvas, antialias: true, forceWebGL, alpha: false })
  try {
    await renderer.init()
  } catch (e) {
    renderer.dispose()
    throw e
  }
  renderer.toneMapping = T.ACESFilmicToneMapping
  const scene = new T.Scene()
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 160)
  camera.position.set(0, 3.18, 10)
  camera.lookAt(0, 0.99, 0)
  const sky = radiance()
  scene.environment = sky
  const geometry = new T.SphereGeometry(1, 512, 320)
  const initial = new T.MeshBasicMaterial({ color: 0x888888 })
  const ball = new T.Mesh<T.SphereGeometry, T.Material>(geometry, initial)
  ball.position.y = 1
  const key = new T.DirectionalLight(0xffffff)
  const fill = new T.DirectionalLight(0xdeeaff)
  fill.position.set(1, 0.6, -0.8)
  const ground = sweep()
  scene.add(ground.mesh, ball, key, fill)
  let finish: ReturnType<typeof shadedSurface> | undefined
  // Keep a separate small draft so that a full-resolution texture need not be
  // reallocated or recompiled on every turn of a control.
  let draft: typeof finish, full: typeof finish
  let state = { ...studioDefaults }
  let stopped = false,
    frame = 0,
    last = 0
  const size = () => {
    const { clientWidth: w, clientHeight: h } = canvas
    if (!w || !h) return
    const dpr = Math.min(2, window.devicePixelRatio || 1, 4096 / Math.max(w, h))
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr))
      renderer.setSize(Math.round(w * dpr), Math.round(h * dpr), false)
    const vertical = (h < 500 ? 1.41 : 1.36) / Math.min(1, w / h) / state.zoom
    camera.top = vertical
    camera.bottom = -vertical
    camera.right = (vertical * w) / h
    camera.left = -camera.right
    camera.updateProjectionMatrix()
  }
  let current: SphereMaps | undefined, report: ((view: DetailWindow | null) => void) | undefined
  let stamp = ''
  let mapsRevision = 0
  const mirror = (a: number) => Math.abs(((((a + 1) % 2) + 2) % 2) - 1)
  function query() {
    if (!report || !current) return
    let view: DetailWindow | null = null
    if (!state.spin && state.zoom > 1 && current.size >= 128 && camera.top > 0) {
      const direction = camera.getWorldDirection(new T.Vector3())
      const offset = camera.position.clone().sub(ball.position)
      const t = -offset.dot(direction)
      const point = offset.addScaledVector(direction, t)
      point.addScaledVector(direction, -Math.sqrt(Math.max(0, 1 - point.lengthSq())))
      point.applyQuaternion(ball.quaternion.clone().invert())
      const { x, y, z } = point,
        dominant = Math.max(Math.abs(x), Math.abs(y), Math.abs(z))
      const [u, v] = dominant === Math.abs(z) ? [x, y] : dominant === Math.abs(y) ? [x, -z] : [-z, y]
      const [w, h] = current.extentM,
        side = Math.min(w, h)
      const grid = canvas.height / camera.top / state.scale
      if (grid > current.size) {
        view = materialDetailWindow({
          base: current.size,
          center: [
            mirror(0.5 + (u * 0.5 * state.scale * side) / w),
            mirror(0.5 - (v * 0.5 * state.scale * side) / h),
          ],
          pixelsPerTile: [Math.ceil((grid * w) / side), Math.ceil((grid * h) / side)],
        })
      }
    }
    const next = JSON.stringify(view)
    if (next !== stamp) {
      stamp = next
      report(view)
    }
  }
  const invalidate = () => {
    if (!stopped && !frame && finish) frame = requestAnimationFrame(render)
  }
  function render(t: number) {
    frame = 0
    if (stopped || !finish) return
    if (state.spin) {
      if (last) ball.rotation.y += Math.min(0.06, (t - last) * 0.001) * 0.32
      last = t
    } else last = 0
    size()
    renderer.render(scene, camera)
    query()
    canvas.dataset.presented = String(mapsRevision)
    canvas.dataset.drawnSize = String(current!.size)
    canvas.dataset.rendered = String(Number(canvas.dataset.rendered ?? 0) + 1)
    if (state.spin) invalidate()
  }
  const observer = new ResizeObserver(invalidate)
  observer.observe(canvas)
  function configure(next: StudioSettings) {
    state = next
    const a = state.angle * rad,
      e = state.elevation * rad
    key.position.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e))
    key.color.setRGB(1 + 0.32 * state.warmth, 1 - 0.08 * Math.abs(state.warmth), 1 - 0.45 * state.warmth)
    key.intensity = state.power
    ground.shadow.value.set(-key.position.x * 0.56, -key.position.z * 0.56)
    fill.intensity = state.ambient * 0.77
    scene.environmentIntensity = state.ambient
    scene.environmentRotation.y = -(state.angle + 43) * rad
    renderer.toneMappingExposure = 2 ** state.exposure
    finish?.configure(state)
    invalidate()
  }
  configure(state)
  return {
    api: 'isWebGPUBackend' in renderer.backend ? 'WebGPU' : 'WebGL 2',
    configure,
    rotate(dx: number, dy: number) {
      ball.rotation.y += dx
      ball.rotation.x += dy
      invalidate()
    },
    reset() {
      ball.rotation.set(0, 0, 0)
      invalidate()
    },
    watch(listener?: typeof report) {
      report = listener
      stamp = ''
      invalidate()
    },
    show(maps: SphereMaps, optics?: MaterialTransfer, detail?: SphereDetail) {
      if (current !== maps) mapsRevision++
      current = maps
      const small = maps.size <= 48
      const prior = small ? draft : full
      const next = prior?.update(maps, optics, detail) ? prior : shadedSurface(maps, optics, detail)
      if (small) draft = next
      else full = next
      if (prior && prior !== next) prior.close()
      next.configure(state)
      ball.material = next.surface
      finish = next
      invalidate()
    },
    close() {
      stopped = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      draft?.close()
      full?.close()
      geometry.dispose()
      ground.close()
      initial.dispose()
      sky.dispose()
      renderer.dispose()
    },
  }
}
