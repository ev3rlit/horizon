import * as T from 'three/src/Three.js'
import { buildYard, type Application, type Target } from './yard'
import {
  surfaces,
  coatIds,
  coatSize,
  coats,
  type SurfaceId,
  type CoatId,
  type FinishId,
} from './surfaces'
import { wear, parts as details } from './wear'
import {
  readCoatAtlas,
  placedBases,
  yardRevision,
  tableWidth,
  coatBytes,
  writeCoat,
  type LocalEdits,
} from './coat-atlas'
import { bounds, eyeHeight, type Pose } from './level'
import { finishOf, contactField } from './finishes'
import { vertex, sky, fragment } from './light'

export type Pixels = { width: number; color: Uint8Array; wet: Uint8Array; physical: Uint8Array }
type Channel = 'color' | 'wet' | 'physical'
const ids = Object.keys(surfaces) as SurfaceId[]
const channels: Channel[] = ['color', 'wet', 'physical']
export type Look = {
  wet: number
  rain: number
  night: number
  channel: number
  time: number
  showCoats?: boolean
}
export type Yard = ReturnType<typeof createYard>
function texture(t: T.Texture) {
  t.wrapS = t.wrapT = T.RepeatWrapping
  t.colorSpace = T.NoColorSpace
  t.generateMipmaps = true
  t.minFilter = T.LinearMipmapLinearFilter
  t.magFilter = T.LinearFilter
  t.anisotropy = 4
  t.needsUpdate = true
  return t
}
function release(t: T.Texture) {
  if (t.image instanceof ImageBitmap) t.image.close()
  t.dispose()
}
function drizzle() {
  const v = [],
    phase = []
  let s = 3331
  const random = () => (s = Math.imul(s, 16807) >>> 0) / 4294967296
  for (let i = 0; i < 2600; i++) {
    const x = random() * 15 - 7.5,
      z = random() * 13 - 6,
      y = random() * 9
    v.push(x, y, z, x, y, z)
    phase.push(0, 1)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(v, 3))
  g.setAttribute('tip', new T.Float32BufferAttribute(phase, 1))
  const m = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { time: { value: 0 }, rain: { value: 0 } },
    vertexShader: `attribute float tip; uniform float time; varying float alpha;
    void main(){ vec3 p=position;p.y=mod(p.y-time*(5.8+.3*sin(position.x*11.)),9.);
    p.x+=p.y*.095;p+=vec3(.015,.155,0.)*tip;
    alpha=smoothstep(.35,2.,length(cameraPosition-p))*(.25+.75*tip);
    gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
    fragmentShader: `varying float alpha; uniform float rain; void main(){gl_FragColor=vec4(.77,.87,.96,.27*alpha*rain);}`,
  })
  const l = new T.LineSegments(g, m)
  l.frustumCulled = false
  return l
}

export function createYard(
  canvas: HTMLCanvasElement,
  edits: Partial<Record<FinishId, Pixels>>,
  local: LocalEdits = new Map(),
) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false,
  })
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(63, 1, 0.042, 75),
    mirrored = camera.clone()
  const light = new T.OrthographicCamera(-12, 12, 12, -12, 0.2, 52)
  const shadow = new T.WebGLRenderTarget(2048, 2048, { depthTexture: new T.DepthTexture(2048, 2048) })
  const plain = new T.MeshBasicMaterial({ side: T.DoubleSide })
  const mirror = new T.WebGLRenderTarget(640, 360)
  const yard = buildYard()
  const field = contactField(yard.blocks)
  const contact = new T.DataTexture(field.data, field.width, field.height, T.RedFormat)
  contact.minFilter = contact.magFilter = T.LinearFilter
  contact.needsUpdate = true
  const masks = new Uint8Array(wear.planes.length * wear.size ** 2)
  wear.planes.forEach((plane, i) => masks.set(plane, i * plane.length))
  const coatMasks = new T.DataArrayTexture(masks, wear.size, wear.size, wear.planes.length)
  coatMasks.format = T.RedFormat
  coatMasks.generateMipmaps = true
  coatMasks.minFilter = T.LinearMipmapLinearFilter
  coatMasks.magFilter = T.LinearFilter
  coatMasks.needsUpdate = true
  const layers = new Uint8Array(coatBytes)
  const coatMaps = new T.DataArrayTexture(layers, coatSize, coatSize, coatIds.length * 3)
  texture(coatMaps)
  const placementLimit = 64
  const bases = placedBases(yard.targets, placementLimit)
  function baseTexture() {
    const bytes = bases.pixels()
    const map = new T.DataArrayTexture(
      bytes,
      coatSize,
      coatSize,
      bytes.length / (coatSize * coatSize * 4),
    )
    texture(map)
    return map
  }
  function place(hit: Target, pixels?: Pixels, extentM?: readonly [number, number]) {
    if (closed) throw Error('Disposed yard')
    const before = bases.pixels()
    const slot = bases.place(hit, pixels, extentM)
    const atlas = u.placedMaps.value
    if (before !== bases.pixels()) {
      u.placedMaps.value = baseTexture()
      // Queue copied slots too, even if several placements arrive before the next draw.
      for (let i = 0; i < bases.count() * 3; i++) u.placedMaps.value.addLayerUpdate(i)
      atlas.dispose()
    } else if (slot !== undefined) {
      for (let i = 0; i < 3; i++) atlas.addLayerUpdate(slot * 3 + i)
      atlas.needsUpdate = true
    }
    refresh()
  }
  function makeControls(table = bases.table(local)) {
    const controls = new T.DataTexture(table.data, tableWidth, table.height, T.RGBAFormat, T.FloatType)
    controls.needsUpdate = true
    return controls
  }
  function refresh() {
    const old = u.coatTable.value
    const table = bases.table(local)
    if (!old.image.data || table.height !== old.image.height) {
      u.coatTable.value = makeControls(table)
      old.dispose()
    } else {
      old.image.data.set(table.data)
      old.needsUpdate = true
    }
  }
  function change(index: number, next?: readonly Application[]) {
    if (next) local.set(index, next)
    else local.delete(index)
    refresh()
  }
  function resetCoats() {
    local.clear()
    refresh()
  }
  const u = {
    showCoats: { value: true },
    coatMasks: { value: coatMasks },
    coatMaps: { value: coatMaps },
    placedMaps: { value: baseTexture() },
    coatTable: { value: makeControls() },
    contactMap: { value: contact },
    floorRect: { value: new T.Vector4(-bounds.x, bounds.near, 2 * bounds.x, bounds.far - bounds.near) },
    lightVP: { value: new T.Matrix4() },
    reflectedVP: { value: new T.Matrix4() },
    depthMap: { value: shadow.depthTexture },
    mirror: { value: null as T.Texture | null },
    wet: { value: 0 },
    night: { value: 0 },
    sun: { value: new T.Vector3() },
    clockTime: { value: 0 },
    rain: { value: 0 },
    channel: { value: 0 },
    reflecting: { value: false },
  }
  const loaded = new Map<SurfaceId, Record<Channel, T.Texture>>()
  const parts = yard.parts.map(({ geometry, id }) => {
    const binding = finishOf(id)
    const m = new T.ShaderMaterial({
      side: T.DoubleSide,
      vertexColors: true,
      uniforms: {
        ...u,
        paving: { value: binding.paving },
        translucent: { value: binding.translucent },
        windowPane: { value: binding.windowPane },
        glowing: { value: binding.glowing },
        localUV: { value: binding.coordinates !== 'world' },
        extent: { value: binding.extent },
        albedo: { value: null },
        soaked: { value: null },
        details: { value: null },
      },
      vertexShader: vertex,
      fragmentShader: fragment,
    })
    const mesh = new T.Mesh(geometry, m)
    mesh.name = id
    mesh.userData.source = binding.source
    scene.add(mesh)
    return mesh
  })
  const ground = parts.find((p) => p.name === 'floor')!
  const rain = drizzle()
  scene.add(rain)
  const dome = new T.Mesh(
    new T.SphereGeometry(48, 40, 16),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: u,
      vertexShader: `varying vec3 dir;
    void main(){dir=position;gl_Position=projectionMatrix*viewMatrix*vec4(cameraPosition+position,1.);}`,
      fragmentShader:
        sky + `varying vec3 dir;void main(){gl_FragColor=vec4(film(air(normalize(dir))),1.);}`,
    }),
  )
  dome.frustumCulled = false
  scene.add(dome)
  const halos = new T.Points(
    new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(yard.bulbs.flat(), 3)),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms: u,
      vertexShader: `void main(){vec4 v=viewMatrix*vec4(position,1.);v.z+=.15;gl_Position=projectionMatrix*v;gl_PointSize=clamp(440./max(.6,-v.z),7.,184.);}`,
      fragmentShader: `uniform float night; void main(){float d=2.*length(gl_PointCoord-.5);gl_FragColor=vec4(1.,.58,.2,max(0.,exp(-4.2*d)-.016)*(.32+night*.39));}`,
    }),
  )
  scene.add(halos)
  const abort = new AbortController()
  let closed = false
  function set(id: SurfaceId, maps: Record<Channel, T.Texture>) {
    const prev = loaded.get(id)
    if (prev) Object.values(prev).forEach(release)
    loaded.set(id, maps)
    for (const mesh of parts)
      if (mesh.userData.source === id) {
        const uniforms = mesh.material.uniforms
        uniforms.albedo.value = maps.color
        uniforms.soaked.value = maps.wet
        uniforms.details.value = maps.physical
      }
  }
  function apply(id: FinishId, px: Pixels) {
    if (Object.hasOwn(coats, id)) {
      writeCoat(layers, id as CoatId, px)
      coatMaps.needsUpdate = true
      return
    }
    const maps = {} as Record<Channel, T.Texture>
    for (const channel of channels) {
      const t = new T.DataTexture(px[channel], px.width, px.width, T.RGBAFormat)
      t.flipY = true
      maps[channel] = texture(t)
    }
    set(id as SurfaceId, maps)
  }
  async function readCoats(overrides: typeof edits) {
    const url = new URL('./maps/coats.rgba.gz', import.meta.url)
    const response = await fetch(url, { signal: abort.signal })
    const bytes = await readCoatAtlas(response)
    if (closed) return
    layers.set(bytes)
    for (const id of coatIds) {
      const override = overrides[id]
      if (override) writeCoat(layers, id, override)
    }
    coatMaps.needsUpdate = true
  }
  async function prepare(overrides = edits) {
    await Promise.all([
      readCoats(overrides),
      ...ids.map(async (id) => {
        if (overrides[id]) {
          apply(id, overrides[id])
          return
        }
        const maps = {} as Record<Channel, T.Texture>
        await Promise.all(
          channels.map(async (channel) => {
            const file = id + '-' + channel
            const url = new URL(`./maps/${file}.png`, import.meta.url)
            const response = await fetch(url, { signal: abort.signal })
            if (!response.ok) throw Error(file + ' ' + response.status)
            const image = await createImageBitmap(await response.blob(), {
              imageOrientation: 'flipY',
              premultiplyAlpha: 'none',
              colorSpaceConversion: 'none',
            })
            if (closed) {
              image.close()
              return
            }
            maps[channel] = texture(new T.Texture(image))
          }),
        )
        if (!closed) set(id, maps)
      }),
    ])
  }
  function resize(width: number, height: number) {
    if (width <= 0 || height <= 0) return
    const d = Math.min(devicePixelRatio, 1.5, Math.sqrt(2350000 / (width * height)))
    renderer.setSize(Math.round(width * d), Math.round(height * d), false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    mirror.setSize(Math.floor(width * d * 0.62), Math.floor(height * d * 0.62))
  }
  let prior = -1
  function draw(p: Pose, state: Look) {
    const { wet, night, channel, time } = state
    camera.position.set(p.x, eyeHeight, p.z)
    camera.rotation.set(p.pitch, -p.yaw, 0, 'YXZ')
    camera.updateMatrixWorld()
    u.showCoats.value = state.showCoats ?? true
    u.wet.value = wet
    u.channel.value = channel
    u.night.value = night
    u.clockTime.value = time
    u.rain.value = state.rain
    u.mirror.value = null
    if (
      prior < 0 ||
      Math.abs(night - prior) > 0.12 ||
      ((night === 1 || night === 0) && night !== prior)
    ) {
      prior = night
      u.sun.value.set(5.7 - 13.1 * night, 10.8, 8.7).normalize()
      light.position.copy(u.sun.value).multiplyScalar(23)
      light.lookAt(0, 0, 0)
      light.updateMatrixWorld()
      u.lightVP.value.multiplyMatrices(light.projectionMatrix, light.matrixWorldInverse)
      rain.visible = halos.visible = dome.visible = false
      scene.overrideMaterial = plain
      renderer.setRenderTarget(shadow)
      renderer.render(scene, light)
      scene.overrideMaterial = null
      dome.visible = true
    }
    rain.visible = false
    halos.visible = channel === 0
    if (wet > 0.001 && !channel) {
      mirrored.copy(camera)
      mirrored.position.y = -eyeHeight
      mirrored.rotation.set(-p.pitch, -p.yaw, 0, 'YXZ')
      mirrored.updateMatrixWorld()
      u.reflectedVP.value.multiplyMatrices(mirrored.projectionMatrix, mirrored.matrixWorldInverse)
      ground.visible = false
      u.reflecting.value = true
      renderer.setRenderTarget(mirror)
      renderer.render(scene, mirrored)
      u.mirror.value = mirror.texture
      ground.visible = true
      u.reflecting.value = false
    }
    rain.visible = state.rain > 0.001 && !channel
    rain.material.uniforms.time.value = time
    rain.material.uniforms.rain.value = state.rain
    renderer.setRenderTarget(null)
    renderer.render(scene, camera)
  }
  const ray = new T.Raycaster()
  const target = new T.Vector2()
  function pick(x = 0, y = 0) {
    ray.setFromCamera(target.set(x, y), camera)
    const nearest = ray.intersectObjects<T.Mesh>(parts, false)[0]
    if (!nearest || nearest.faceIndex == null) return
    const index = nearest.object.geometry.attributes.coating.getZ(nearest.faceIndex * 3)
    return yard.targets[index]
  }
  function hit(x = 0, y = 0): SurfaceId | undefined {
    const picked = pick(x, y)
    if (picked) return finishOf(details[picked.part].base).source
  }
  function dispose() {
    closed = true
    abort.abort()
    for (const m of [...parts, halos, dome, rain]) {
      m.geometry.dispose()
      m.material.dispose()
    }
    for (const maps of loaded.values()) Object.values(maps).forEach(release)
    coatMasks.dispose()
    coatMaps.dispose()
    u.placedMaps.value.dispose()
    u.coatTable.value.dispose()
    contact.dispose()
    mirror.dispose()
    shadow.dispose()
    plain.dispose()
    renderer.dispose()
  }
  return {
    prepare,
    apply,
    draw,
    resize,
    hit,
    pick,
    change,
    resetCoats,
    place,
    placementLimit,
    assemblyRevision: yardRevision(yard),
    placementCount: bases.count,
    targets: yard.targets as readonly Target[],
    dispose,
    blocks: yard.blocks,
    renderer,
  }
}
