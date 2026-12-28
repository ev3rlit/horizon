import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Hall } from './hall'
import type { World } from '../../../packages/engine/src/world'

function surface(width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  paint(canvas.getContext('2d')!)
  const t = new T.CanvasTexture(canvas)
  t.colorSpace = T.SRGBColorSpace
  t.anisotropy = 8
  return t
}
function sign(text: string, sub: string, highlight = false) {
  const map = surface(1024, 174, (c) => {
    c.fillStyle = highlight ? '#dc5628' : '#143a3b'
    c.fillRect(0, 0, 1024, 174)
    c.fillStyle = '#fff6dc'
    c.font = 'bold 94px sans-serif'
    c.fillText(text, 36, 118, 155)
    c.fillStyle = highlight ? '#fff3d9' : '#acf1d9'
    c.font = 'bold 62px sans-serif'
    c.fillText(sub, 256, 112, 733)
    c.fillRect(210, 41, 3, 93)
  })
  return new T.Mesh(new T.PlaneGeometry(2.9, 0.49), new T.MeshBasicMaterial({ map }))
}
function oak() {
  let seed = 142
  const rnd = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32
  const map = surface(1024, 1024, (c) => {
    c.fillStyle = '#956e49'
    c.fillRect(0, 0, 1024, 1024)
    for (let i = 0; i < 16; i++) {
      const y = i * 64
      c.fillStyle = 'hsl(' + (31 + rnd() * 4) + ' 35% ' + (63 + rnd() * 10) + '%)'
      c.fillRect(0, y, 1024, 63)
      const split = Math.floor(rnd() * 1024)
      c.fillStyle = '#816040'
      c.fillRect(split, y, 1, 63)
      for (let j = 0; j < 92; j++) {
        const x = rnd() * 1024,
          v = y + rnd() * 62
        c.globalAlpha = 0.02 + 0.13 * rnd()
        c.fillStyle = rnd() > 0.45 ? '#f9e5b9' : '#41260d'
        c.fillRect(x, v, rnd() * 240, rnd() * 1.5)
      }
      c.globalAlpha = 1
    }
  })
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.repeat.set(7, 6)
  return map
}
function softSpot() {
  const map = surface(128, 128, (c) => {
    const fade = c.createRadialGradient(64, 64, 0, 64, 64, 64)
    fade.addColorStop(0, '#15302df0')
    fade.addColorStop(0.58, '#1a232070')
    fade.addColorStop(1, '#15221d00')
    c.fillStyle = fade
    c.fillRect(0, 0, 128, 128)
  })
  return new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false })
}
const flat = (color: number) => new T.MeshStandardMaterial({ color, roughness: 0.68 })

export function buildRoom(hall: Hall, world: World) {
  const scene = new T.Scene()
  scene.background = new T.Color(world.environment.horizon)
  scene.fog = new T.FogExp2(0xe5e6d9, 0.017)
  const sky = new T.HemisphereLight(0xe8f8ff, 0xe4c4a5, 1.53)
  scene.add(sky)
  const sun = new T.DirectionalLight(world.environment.sun, 2.55)
  sun.position.set(-10, 18, 11)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -21, right: 21, top: 20, bottom: -20, near: 0.1, far: 55 })
  sun.shadow.normalBias = 0.012
  sun.shadow.bias = -0.00025
  sun.shadow.camera.updateProjectionMatrix()
  scene.add(sun)
  const rim = new T.DirectionalLight(0xd6efff, 1.08)
  rim.position.set(4, 5, -7)
  scene.add(rim)
  const iron = flat(0x234449),
    wood = flat(0xc99561),
    bone = flat(0xf1ead6),
    plaster = flat(0xd8d7c8),
    rubber = flat(0x24484a)
  const safety = flat(0xdf572a),
    lines = flat(0xe9d9af)
  const trim = flat(0x708a84)
  const light = new T.MeshBasicMaterial({ color: 0xfff3ce })
  const pieces = new Map<T.Material, T.BufferGeometry[]>()
  function block(
    material: T.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    angle = 0,
  ) {
    const geo = new T.BoxGeometry(w, h, d).rotateY(angle).translate(x, y, z)
    if (!pieces.has(material)) pieces.set(material, [])
    pieces.get(material)!.push(geo)
  }
  const floor = new T.Mesh(
    new T.PlaneGeometry(36, 28),
    new T.MeshStandardMaterial({ map: oak(), roughness: 0.62 }),
  )
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)
  for (const side of [-1, 1]) {
    block(plaster, 0, 1.5, side * 14, 36, 3, 0.32)
    block(iron, 0, 0.4, side * 13.81, 36, 0.8, 0.08)
    block(iron, 0, 3, side * 13.8, 36, 0.12, 0.2)
    block(plaster, side * 18, 1.5, 0, 0.32, 3, 28)
    block(iron, side * 17.8, 0.4, 0, 0.12, 0.8, 28)
    block(wood, side * 17.76, 3, 0, 0.16, 0.17, 28)
    for (let i = -18; i <= 18; i += 1.5) {
      block(iron, i, 5.1, side * 13.9, 0.07, 4.3, 0.12)
      if (i % 3 === 0) block(wood, i, 3.65, side * 13.65, 0.19, 7.3, 0.28)
    }
    for (let i = -14; i <= 14; i += 2) block(iron, side * 17.9, 5, i, 0.12, 4, 0.085)
    for (const h of [4.7, 6.7]) {
      block(iron, 0, h, side * 13.94, 36, 0.07, 0.15)
      block(iron, 17.9 * side, h, 0, 0.15, 0.07, 28)
    }
    // Louvered wall panels give the camera a quiet scale reference between devices.
    for (const y of [0.79, 0.91, 2.73, 2.94]) {
      block(trim, 0, y, side * 13.79, 36, 0.035, 0.06)
      block(trim, side * 17.78, y, 0, 0.06, 0.035, 28)
    }
    for (let i = -16.5; i < 18; i += 3) {
      block(trim, i, 1.86, side * 13.82, 0.022, 1.75, 0.06)
      for (let k = 0; k < 5; k++) block(iron, i, 0.27 + k * 0.062, side * 13.744, 1.38, 0.024, 0.03)
    }
    for (let i = -13; i < 14; i += 2) {
      block(trim, side * 17.81, 1.86, i, 0.065, 1.75, 0.021)
      for (let k = 0; k < 5; k++) block(iron, side * 17.74, 0.27 + k * 0.062, i, 0.03, 0.024, 1.14)
    }
    for (const x of [-5.6, 5.6]) block(lines, x, 0.005, side * 4.5, 0.045, 0.008, 15)
    block(lines, 0, 0.005, side * 4.4, 27, 0.011, 0.045)
    for (let i = -8; i <= 8; i++) block(safety, i * 0.19, 0.008, side * 4.4, 0.115, 0.012, 0.11)
  }
  for (let i = -18; i <= 18; i += 3) {
    block(wood, i, 7, 0, 0.24, 0.47, 28)
    block(iron, i, 6.71, 0, 0.3, 0.14, 28)
    for (let k = -10; k <= 10; k += 5) block(light, i, 6.62, k, 0.16, 0.05, 3.6)
  }
  for (let i = -12; i <= 12; i += 4) block(iron, 0, 7.25, i, 36, 0.16, 0.16)
  const spot = softSpot()
  const signs = new Map<string, T.Mesh>()
  for (const [id, a] of hall.items) {
    const { x, y, z, ry } = hall.poses.pose(id)
    const g = new T.Group()
    g.name = id
    g.userData.station = id
    g.position.set(x, y, z)
    g.rotation.y = ry
    const part = (
      material: T.Material,
      lx: number,
      ly: number,
      lz: number,
      w: number,
      h: number,
      d: number,
    ) =>
      block(
        material,
        x + Math.cos(ry) * lx + Math.sin(ry) * lz,
        y + ly,
        z - Math.sin(ry) * lx + Math.cos(ry) * lz,
        w,
        h,
        d,
        ry,
      )
    part(iron, 0, 0.095, 0, 5.34, 0.19, 3.68)
    part(wood, 0, 0.19, 0, 5.42, 0.095, 3.77)
    part(bone, 0, 0.244, 0, 5.38, 0.05, 3.74)
    part(rubber, 0, 0.274, 0, 5.02, 0.01, 3.41)
    for (const edge of [-1, 1]) {
      part(safety, edge * 2.34, 0.07, 1.855, 0.42, 0.09, 0.02)
      for (let j = 0; j < 24; j++)
        part(lines, edge * 2.59, 0.275, -1.53 + j * 0.132, j % 4 === 0 ? 0.123 : 0.07, 0.014, 0.019)
    }
    const shade = new T.Mesh(new T.PlaneGeometry(7, 5.5), spot)
    shade.position.y = 0.014
    shade.rotation.x = -Math.PI / 2
    g.add(shade)
    const shadow = new T.Mesh(new T.PlaneGeometry(4.5, 2.5), spot)
    shadow.position.y = 0.282
    shadow.rotation.x = -Math.PI / 2
    g.add(shadow)
    const label = sign(
      id === a.device.id ? a.device.number : a.device.number + '′',
      a.device.title,
      id === 'bench',
    )
    label.name = a.device.title
    const height =
      a.device.id === 'drop'
        ? 3.93
        : a.device.id === 'wind'
          ? 3.65
          : a.device.id === 'twist'
            ? 3.32
            : 3.04
    label.position.set(0, height, -1.65)
    signs.set(id, label)
    g.add(label)
    part(iron, 0, height, -1.71, 3, 0.55, 0.11)
    for (const s of [-1, 1]) part(iron, 1.41 * s, height / 2, -1.74, 0.053, height, 0.07)
    a.view.root.position.y = 0.29
    g.add(a.view.root)
    scene.add(g)
  }
  for (const [mat, parts] of pieces) {
    const obj = new T.Mesh(mergeGeometries(parts), mat)
    obj.castShadow = mat === iron || mat === wood
    obj.receiveShadow = true
    scene.add(obj)
    for (const geo of parts) geo.dispose()
  }
  return { scene, signs }
}

export function freeRoom(scene: T.Object3D) {
  const resources = new Set<{ dispose(): void }>()
  scene.traverse((obj) => {
    if (obj instanceof T.Mesh || obj instanceof T.Line || obj instanceof T.Points) {
      resources.add(obj.geometry)
      for (const m of [obj.material].flat()) {
        resources.add(m)
        if (m.map) resources.add(m.map)
      }
    }
    if (obj instanceof T.DirectionalLight) resources.add(obj.shadow)
  })
  for (const r of resources) r.dispose()
}
