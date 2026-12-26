/** Everlight scene declaration and screen-space command projection. @module */
import { perspective } from 'everlight-engine/core'
import { model, disc, rotate, box, translate } from 'everlight-engine/modeling'
import {
  camera,
  compileScene,
  directional,
  geometry,
  group,
  hemisphere,
  instances,
  material,
  mesh,
  pbr,
  scene,
  texture,
  background,
} from 'everlight-engine/scene'
import { webglScene, type Pixels } from '../../packages/scene/src/scene'
import { type Kind, stats, tagged } from './arsenal'
import { type Battle, type Unit, limit } from './battle'
import { clamp, point, type Point } from './board'
import { models, scenery } from './models'

const lens = 36
const focal = 0.5 / Math.tan((lens * Math.PI) / 360)
const colors = ['#0976df', '#e43526']
const tape = ['#66eaff', '#ff735b']
const pieces = Object.entries(models).flatMap(([name, parts]) =>
  Object.entries(parts).map(([surface, part]) => ({
    kind: name as Kind,
    id: name + surface,
    surface,
    shape: model(part),
  })),
)
const surfaces: Record<keyof typeof scenery, string> = {
  stationery: 'paper',
  ceramic: 'porcelain',
  puddle: 'stain',
  oak: 'wood',
}
const shadow = { castShadow: true, receiveShadow: true }
export function planDesk() {
  return compileScene(
    scene(
      background('#d2b996'),
      group('orbit'),
      camera('eye', perspective(lens), { parent: 'orbit', near: 0.12, far: 120 }),
      hemisphere('sky', { color: '#fffafa', ground: '#e3d6c8', intensity: 1.56 }),
      directional('sun', {
        position: [-12, 23, -10],
        color: '#fff1da',
        intensity: 2.32,
        shadow: {
          width: 34,
          height: 30,
          near: 0.1,
          far: 60,
          resolution: 2048,
          bias: -0.00024,
          normalBias: 0.018,
          radius: 3,
        },
      }),
      directional('fill', { position: [6, 7, 3], color: '#d7ebff', intensity: 0.63 }),
      texture('grain', 'linear', 'linear', 'srgb'),
      texture('fibres', 'linear', 'linear', 'srgb'),
      pbr('wood', { map: 'grain', roughness: 0.51 }),
      pbr('team', { roughness: 0.33, metalness: 0.09 }),
      pbr('steel', { color: '#e3edfa', roughness: 0.24, metalness: 0.62 }),
      pbr('paper', { vertexColors: true, roughness: 0.86, map: 'fibres' }),
      pbr('rubber', { vertexColors: true, roughness: 0.94, map: 'fibres' }),
      pbr('porcelain', { vertexColors: true, roughness: 0.18 }),
      pbr('stain', { color: '#784722', opacity: 0.62, roughness: 0.14 }),
      ...Object.entries(scenery).map(([id, shape]) =>
        scene(
          geometry(id + 'Shape', shape),
          mesh(id, id + 'Shape', surfaces[id as keyof typeof scenery], {
            castShadow: id === 'stationery' || id === 'ceramic',
            receiveShadow: true,
          }),
        ),
      ),
      ...pieces.map(({ id, surface, shape }) =>
        scene(
          geometry(id + 'Shape', shape),
          instances(id, id + 'Shape', surface, limit * 2, { ...shadow, colors: surface === 'team' }),
        ),
      ),
      material('marker', { shading: 'unlit' }),
      geometry(
        'circle',
        model(rotate(-Math.PI / 2, 0, 0, disc({ radius: 1, innerRadius: 0.946, segments: 48 }))),
      ),
      instances('rings', 'circle', 'marker', 100, { colors: true }),
      geometry(
        'pin',
        model(
          box([0.21, 0.042, 0.046]),
          [-1, 1].map((s) => translate(0.095 * s, -0.065, 0, box([0.032, 0.16, 0.046]))),
        ),
      ),
      instances('pins', 'pin', 'steel', 64, shadow),
      geometry('spark', model(box([0.145, 0.042, 0.047]))),
      instances('sparks', 'spark', 'marker', 256, { colors: true }),
    ),
  )
}

export function textures() {
  let seed = 1057
  const noise = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5
  const pixels = (width: number, height: number, wood: boolean): Pixels => {
    const data = new Uint8Array(width * height * 4)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = 4 * (y * width + x)
        const v =
          y +
          2.4 * Math.sin(y * 0.043 + x * 0.009) +
          6 * Math.sin(x * 0.004 + y * 0.018) +
          0.8 * Math.sin(x * 0.026 + y * 0.078)
        const streak = Math.sin(v * 0.27 + Math.sin(v * 0.034) * 4)
        const lum =
          streak * 5 +
          Math.sin(v * 1.17) * 3.4 +
          Math.sin(v * 0.054) * 6 -
          12 * Math.pow(Math.max(0, Math.cos(v * 0.62)), 7) +
          noise() * 13
        const fiber = 244 + noise() * 18
        data[i] = wood ? 189 + lum : fiber
        data[i + 1] = wood ? 137 + lum : fiber
        data[i + 2] = wood ? 89 + lum * 0.82 : fiber
        data[i + 3] = 255
      }
    return { data, width, height }
  }
  return new Map([
    ['grain', pixels(1536, 1024, true)],
    ['fibres', pixels(128, 128, false)],
  ])
}

export function view() {
  let width = 1,
    height = 1
  const c = { x: 0, z: 0.65, yaw: 0, zoom: 1, macro: false }
  function size(w: number, h: number) {
    width = w
    height = h
  }
  function lensPose() {
    const pitch = c.macro ? 0.43 : 1.035
    const radius = (c.macro ? 7.6 : Math.max(32, (48 * height) / width)) / c.zoom
    return { pitch, radius }
  }
  function orient(dx: number, dz: number) {
    const a = c.yaw
    return point(c.x + dx * Math.cos(a) + dz * Math.sin(a), c.z + dz * Math.cos(a) - dx * Math.sin(a))
  }
  function ground(x: number, y: number) {
    const { pitch, radius } = lensPose(),
      u = (x - width / 2) / (height * focal),
      v = (height / 2 - y) / (height * focal)
    const t = (radius * Math.sin(pitch)) / Math.max(0.001, Math.sin(pitch) - v * Math.cos(pitch))
    return orient(t * u, radius * Math.cos(pitch) - t * (Math.cos(pitch) + v * Math.sin(pitch)))
  }
  function pan(dx: number, dz: number) {
    const p = orient(dx, dz)
    c.x = clamp(p.x, 13)
    c.z = clamp(p.z, 7)
  }
  function visible(p: Point) {
    const { radius, pitch } = lensPose()
    return radius - ((p.x - c.x) * Math.sin(c.yaw) + (p.z - c.z) * Math.cos(c.yaw)) * Math.cos(pitch) > 1
  }
  return { c, size, lensPose, ground, pan, visible }
}
export function stage(canvas: HTMLCanvasElement) {
  const renderer = webglScene(canvas, planDesk(), 'eye', { textures: textures() })
  const camera = view()
  function resize() {
    camera.size(innerWidth, innerHeight)
    renderer.resize(innerWidth, innerHeight, Math.min(devicePixelRatio, 1.6))
  }
  resize()
  const sync = present(renderer.state, camera)
  function draw(game: Battle, selection: Unit[]) {
    sync(game, selection)
    renderer.draw()
  }
  return { draw, resize, camera, screen: renderer.screen, dispose: renderer.dispose }
}
export function present(state: ReturnType<typeof webglScene>['state'], camera: ReturnType<typeof view>) {
  const { c } = camera
  const rings = state.batch('rings'),
    sparks = state.batch('sparks'),
    pins = state.batch('pins')
  const batches = pieces.map((p) => ({ ...p, batch: state.batch(p.id) }))
  function draw(game: Battle, selection: Unit[]) {
    const { radius, pitch } = camera.lensPose()
    Object.assign(state.pose('orbit'), { x: c.x, z: c.z, ry: c.yaw })
    Object.assign(state.pose('eye'), {
      rx: -pitch,
      y: radius * Math.sin(pitch),
      z: radius * Math.cos(pitch),
    })
    rings.clear()
    sparks.clear()
    pins.clear()
    for (const p of batches) p.batch.clear()
    for (const u of game.units) {
      const { x, z, kind: k, side, actor: a } = u
      const size =
        k === 'HQ' ? 1.83 : k === 'Pencil' || k === 'Scissors' ? 1.28 : k === 'Clip' ? 0.77 : 1.06
      const wear =
        k === 'Eraser'
          ? 0.68 + (0.32 * a.read('Armor')) / stats.Eraser.armor
          : k === 'Pencil'
            ? 0.8 + (0.2 * a.read('Load')) / 3
            : 1
      const hit = game.impacts.find((i) => i.id === u.id)
      const lift = hit ? 0.105 * Math.sin(((game.tick - hit.time) * Math.PI) / 8) : 0
      for (const p of batches)
        if (p.kind === k) {
          p.batch.push(
            x,
            0.026 + lift,
            z,
            wear,
            1,
            1,
            0,
            u.angle,
            0,
            p.surface === 'team' ? colors[side] : undefined,
          )
        }
      if (selection.includes(u)) rings.push(x, 0.044, z, size, 1, size, 0, 0, 0, tape[side])
      if (tagged(a, 'State.Bound')) rings.push(x, 0.32, z, 0.75, 1, 0.75, 0, 0, 0, '#ffd240')
    }
    for (const hit of game.impacts) {
      const { from, to, side } = hit,
        t = (game.tick - hit.time) / 8
      const dx = to.x - from.x,
        dz = to.z - from.z
      if (hit.kind === 'Stapler')
        pins.push(
          from.x + t * dx,
          0.46 + 0.36 * Math.sin(t * Math.PI),
          from.z + t * dz,
          1.6,
          1.6,
          1.6,
          0,
          Math.atan2(dx, dz),
          0,
        )
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3
        sparks.push(
          to.x + t * Math.cos(a),
          0.29 + Math.sin(Math.PI * t) * 0.58,
          to.z + t * Math.sin(a),
          1 - t,
          1,
          1,
          0,
          -a,
          0.4,
          i % 2 ? tape[side] : '#fff4ce',
        )
      }
    }
  }
  return draw
}
