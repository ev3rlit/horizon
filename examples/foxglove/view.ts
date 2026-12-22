import * as T from 'three'
import { hash } from '../../src/engine/field-noise'
import { forest } from './forest'
import { box, disc, plane, polyhedron, rotate, sphere } from '../../src/engine/modeling'
import { bake } from './geometry'
import { fox, monsters, wing } from './models'
import { orbit, type Run, type Effect, type Point } from './game'
import { creatures, type Species } from './rules'

const tilt = 0.895
const dummy = new T.Object3D(),
  tint = new T.Color()
function gradient() {
  const values = new Uint8Array(64 * 64 * 4)
  for (let i = 0; i < 4096; i++) {
    const d = Math.hypot((i % 64) - 31.5, Math.floor(i / 64) - 31.5) / 32
    values.set([255, 255, 255, 255 * Math.max(0, 1 - d * d) ** 3], i * 4)
  }
  const map = new T.DataTexture(values, 64, 64)
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}
export function createView(canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const scene = new T.Scene()
  scene.background = new T.Color('#173e34')
  const camera = new T.OrthographicCamera(-10, 10, 8, -8, 0.1, 100)
  const sun = new T.DirectionalLight('#fff0c5', 2.23)
  sun.position.set(-9, 15, -6)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -19, right: 19, top: 18, bottom: -18, near: 0.1, far: 46 })
  sun.shadow.normalBias = 0.026
  sun.shadow.bias = -0.00024
  sun.shadow.radius = 2
  const fill = new T.DirectionalLight('#fff7ed', 0.61)
  fill.position.set(2, 4, 6)
  scene.add(sun.target, sun, fill, new T.HemisphereLight('#e9f5ff', '#bad2ef', 1.27))
  const breeze = forest(scene)
  const paint = new T.MeshLambertMaterial({ vertexColors: true })
  const hero = new T.Group()
  scene.add(hero)
  function joint(parts: Parameters<typeof bake>[0]) {
    const mesh = new T.Mesh(bake(parts), paint)
    mesh.castShadow = true
    hero.add(mesh)
    return mesh
  }
  const body = joint(fox.body),
    head = joint(fox.head),
    tail = joint(fox.tail),
    cape = joint(fox.cape),
    feet = [joint(fox.foot), joint(fox.foot)]
  const batches: T.InstancedMesh[] = []
  function batch(geo: T.BufferGeometry, material: T.Material, max = 128, shadow = false) {
    const mesh = new T.InstancedMesh(geo, material, max)
    mesh.castShadow = shadow
    mesh.count = 0
    mesh.frustumCulled = false
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    scene.add(mesh)
    batches.push(mesh)
    return (
      x: number,
      y: number,
      z: number,
      size: number,
      color: string | number = 0xffffff,
      ry = 0,
      rx = 0,
      rz = 0,
      sy = size,
      sz = size,
    ) => {
      if (mesh.count >= max) return
      dummy.position.set(x, y, z)
      dummy.rotation.set(rx, ry, rz, 'YXZ')
      dummy.scale.set(size, sy, sz)
      dummy.updateMatrix()
      mesh.setMatrixAt(mesh.count, dummy.matrix)
      mesh.setColorAt(mesh.count++, tint.set(color))
    }
  }
  const actors = Object.fromEntries(
    (Object.keys(monsters) as Species[]).map((k) => [
      k,
      batch(bake(monsters[k]), paint, k === 'elder' ? 1 : 90, true),
    ]),
  ) as Record<Species, ReturnType<typeof batch>>
  const flap = batch(bake(wing), paint, 180, true)
  const map = gradient()
  const plain = new T.MeshBasicMaterial()
  const diamond = batch(
    bake(polyhedron('octahedron')),
    new T.MeshLambertMaterial({ emissive: 0x073538 }),
    360,
  )
  const orb = batch(bake(sphere({ detail: 1 })), plain, 550)
  const arc = batch(bake(box()), plain, 110)
  const shield = batch(
    bake(sphere({ detail: 1 })),
    new T.MeshBasicMaterial({ transparent: true, opacity: 0.19, depthWrite: false }),
    1,
  )
  const sparkle = batch(bake(polyhedron('octahedron')), plain, 768)
  const glow = batch(
    bake(plane()),
    new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, blending: T.AdditiveBlending }),
    620,
  )
  const groundShadow = batch(
    bake(rotate(-Math.PI / 2, 0, 0, plane())),
    new T.MeshBasicMaterial({ map, transparent: true, opacity: 0.74, depthWrite: false }),
    500,
  )
  const ring = batch(
    bake(rotate(-Math.PI / 2, 0, 0, disc({ innerRadius: 0.96, segments: 72 }))),
    new T.MeshBasicMaterial({ transparent: true, opacity: 0.9, depthWrite: false }),
    32,
  )
  const disk = batch(
    bake(rotate(-Math.PI / 2, 0, 0, disc({ segments: 60 }))),
    new T.MeshBasicMaterial({ transparent: true, opacity: 0.32, depthWrite: false }),
    4,
  )
  const shadow = (p: Point, w: number) => groundShadow(p.x, 0.023, p.z, w, 0x0c201c)
  const shine = (x: number, y: number, z: number, w: number, c: string) => glow(x, y, z, w, c, 0, -tilt)
  let height = 16,
    width = 26
  function resize() {
    const aspect = innerWidth / innerHeight
    height = Math.min(21, Math.max(14, Math.min(17.4, 26.3 / aspect), 11.4 / aspect))
    width = height * Math.min(2.55, aspect)
    if (aspect > 2.55) height = width / aspect
    Object.assign(camera, { left: -width / 2, right: width / 2, top: height / 2, bottom: -height / 2 })
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.65, 2000 / innerWidth))
    renderer.setSize(innerWidth, innerHeight, false)
  }
  resize()
  window.addEventListener('resize', resize)
  const bursts: (Effect & { born: number })[] = []
  function effects(t: number, events: Effect[], reduced: boolean) {
    for (const e of events)
      if (
        [
          'chain',
          'block',
          'comet',
          'dash',
          'spark',
          'burst',
          'heal',
          'nova',
          'slam',
          'hurt',
          'level',
        ].includes(e.kind)
      )
        bursts.push({ ...e, born: t })
    let shake = 0
    for (let i = bursts.length - 1; i >= 0; i--) {
      const e = bursts[i],
        age = t - e.born,
        u = age / (e.kind === 'level' ? 0.68 : 0.4)
      if (u >= 1) {
        bursts.splice(i, 1)
        continue
      }
      const color = (
        {
          chain: '#fff295',
          block: '#98ffc9',
          comet: '#ff7541',
          hurt: '#ff482b',
          spark: '#fffabc',
          heal: '#9aff6d',
          burst: '#ffb9fe',
          slam: '#ff4e2e',
          nova: '#ce97ff',
          dash: '#5dfff6',
          level: '#ffdf60',
        } as Partial<Record<Effect['kind'], string>>
      )[e.kind]!
      if (e.end) {
        let ax = e.x,
          az = e.z
        for (let j = 1; j <= 9; j++) {
          const wobble = j === 9 ? 0 : 0.36
          const bx = e.x + ((e.end.x - e.x) * j) / 9 + Math.sin(j * 51) * wobble,
            bz = e.z + ((e.end.z - e.z) * j) / 9 + Math.cos(j * 17) * wobble
          arc(
            (ax + bx) / 2,
            0.92,
            (az + bz) / 2,
            0.11 * (1 - u),
            color,
            Math.atan2(bx - ax, bz - az),
            0,
            0,
            0.09 * (1 - u),
            Math.hypot(bx - ax, bz - az) + 0.05,
          )
          ax = bx
          az = bz
        }
        continue
      }
      if (['hurt', 'slam'].includes(e.kind) && !reduced) shake = 0.14 * (1 - u)
      if (e.kind === 'comet' || e.kind === 'nova' || e.kind === 'slam')
        ring(e.x, 0.19, e.z, e.value * (1 - (1 - u) ** 3), color)
      if (e.kind === 'dash' || e.kind === 'level') ring(e.x, 0.18, e.z, 0.5 + u * 1.43, color)
      for (let j = 0; j < (e.kind === 'spark' ? 6 : 17); j++) {
        const a = j * 2.4,
          d = (0.32 + hash(j, i, 36)) * u * (e.kind === 'nova' ? 4 : 1)
        sparkle(
          e.x + Math.cos(a) * d,
          0.53 + u * (2.67 + Math.sin(a)) - 2.4 * u * u,
          e.z + Math.sin(a) * d,
          0.076 * (1 - u),
          color,
          a,
          u * 5,
          a,
          0.163 * (1 - u),
        )
      }
    }
    return shake * Math.sin(t * 81)
  }
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  function draw(s: Run, t: number, events: Effect[]) {
    for (const batch of batches) batch.count = 0
    const h = s.hero
    if (!s.frame) bursts.length = 0
    const shake = effects(t, events, reduced)
    const cx = h.x,
      cz = h.z
    sun.position.set(cx - 9, 15, cz - 6)
    sun.target.position.set(cx, 0, cz)
    camera.position.set(cx + shake, Math.sin(tilt) * 32 + 0.53, cz + Math.cos(tilt) * 32)
    camera.rotation.x = -tilt
    breeze(t, h)
    hero.position.set(h.x, 0, h.z)
    hero.scale.setScalar(1.12)
    hero.rotation.y = h.angle
    const stride = h.walking ? Math.sin(t * 16) : 0,
      bob = Math.abs(stride) * 0.1 + 0.036 * Math.sin(t * 3.5)
    body.position.y = bob
    head.position.set(0, 1.38 + bob, 0.04)
    head.rotation.x = -0.4 + stride * 0.055
    tail.position.set(-0.14, 0.55 + bob, 0)
    tail.rotation.y = 0.76 + Math.sin(5 * t) * 0.32
    cape.position.set(0.24, 0.93 + bob, -0.2)
    cape.rotation.y = -0.64 + Math.sin(6 * t) * 0.25
    feet.forEach((foot, i) => {
      const side = i ? 1 : -1
      foot.position.set(0.18 * side, 0.17 + Math.max(0, stride * side) * 0.18, stride * side * 0.22)
    })
    hero.visible = !h.immune || h.dash > 0 || Math.sin(t * 38) > -0.5
    shadow(h, 2.03)
    ring(h.x, 0.132, h.z, 0.88 + 0.025 * Math.sin(t * 3), '#ffeb89')
    if (s.blocked) {
      shield(h.x, 1.06, h.z, 1.37, '#55ffbb')
      ring(h.x, 0.4, h.z, 1.15, '#abffb6')
    }
    for (const w of s.wells)
      if (!w.used) {
        ring(w.x, 0.24, w.z, 1.7, '#45fff7')
        shine(w.x, 2.63, w.z, 1.94 + 0.25 * Math.cos(t * 3), '#31dbc9')
      }
    for (const f of s.fields) {
      const cold = f.kind === 'ice'
      disk(f.x, 0.13, f.z, f.r, cold ? '#38c0ff' : '#ffaf43')
      ring(f.x, 0.2, f.z, f.r, cold ? '#9effff' : '#ffc860')
      if (cold) {
        for (let j = 0; j < 13; j++)
          diamond(
            f.x + Math.sin(j * 2.4) * f.r,
            0.26,
            f.z + Math.cos(j * 2.4) * f.r,
            0.14,
            '#b6ffff',
            j,
            0,
            0,
            0.52,
          )
      } else {
        const y = f.life * 13
        orb(f.x, y, f.z, 0.47, '#ffb036')
        shine(f.x, y, f.z, 2.6, '#ff6325')
        for (let i = 0; i < 7; i++)
          sparkle(f.x, y + i * 0.41, f.z, 0.36 - i * 0.04, '#ff6824', 0, 0, 0, 0.61)
      }
    }
    if (h.immune) ring(h.x, 0.18, h.z, 1.06, '#95fffc')
    shine(
      h.x + Math.cos(h.angle) * 0.8 + Math.sin(h.angle) * 0.18,
      1.87 + bob,
      h.z - Math.sin(h.angle) * 0.8 + Math.cos(h.angle) * 0.18,
      1.08,
      '#19ceff',
    )
    if (h.dash)
      for (let i = 1; i < 8; i++)
        shine(
          h.x - i * 0.24 * Math.sin(h.angle),
          0.65,
          h.z - i * 0.24 * Math.cos(h.angle),
          1.6 - i * 0.15,
          '#3afcfc',
        )
    for (const e of s.enemies) {
      const angle = Math.atan2(h.x - e.x, h.z - e.z + Math.abs(e.x - h.x) * 0.48),
        isBat = e.kind === 'bat'
      const phase = t * (e.kind === 'cap' ? 5 : 7) + e.id * 9.31
      const y = isBat ? 1.09 + Math.sin(phase) * 0.14 : Math.abs(Math.sin(phase)) * 0.112
      const size = (e.kind === 'imp' ? 1.18 : 1.08) * (e.elite ? 1.42 : 1)
      if (e.elite) {
        ring(e.x, 0.21, e.z, 1, '#ffb935')
        shine(e.x, y + 0.16, e.z, 2.4, '#ff7a00')
      }
      shadow(e, creatures[e.kind].radius * 3.8)
      const color = e.hit ? 0xff5555 : e.slow ? 0x58cdff : 0xffffff
      actors[e.kind](
        e.x,
        y,
        e.z,
        size,
        color,
        angle,
        -0.24,
        0.08 * Math.sin(phase),
        size + 0.05 * Math.sin(phase),
      )
      if (isBat)
        for (const side of [-1, 1]) {
          flap(
            e.x + 0.21 * side * Math.cos(angle),
            y,
            e.z - 0.21 * side * Math.sin(angle),
            1,
            color,
            angle + (side === -1 ? Math.PI : 0),
            0,
            Math.sin(phase * 2) * 0.72,
          )
        }
    }
    if (s.warning) {
      disk(s.target.x, 0.11, s.target.z, 2.65, '#ff2e26')
      ring(s.target.x, 0.19, s.target.z, 2.65, '#ff603b')
      ring(s.target.x, 0.19, s.target.z, 2.65 * (1 - s.warning), '#fff3ab')
    }
    for (const p of s.drops) {
      const y = 0.42 + Math.sin(t * 3 + p.x) * 0.087,
        color = p.xp === 0 ? '#ff4843' : p.xp === 1 ? '#24fff5' : '#51a0ff'
      shadow(p, 0.72)
      diamond(p.x, y, p.z, 0.168, color, t * 2, 0, 0, 0.293)
      shine(p.x, y, p.z, 1.05, color)
      sparkle(p.x - 0.045, y + 0.115, p.z + 0.083, 0.064, '#fbffff')
    }
    for (const b of s.seeds) {
      orb(b.x, 0.73, b.z, 0.218, '#b30830')
      orb(b.x, 0.84, b.z + 0.08, 0.148, '#fff099')
      shine(b.x, 0.75, b.z, 1.25, '#ff280b')
      ring(b.x, 0.2, b.z, 0.34, '#ff563f')
    }
    for (const b of s.shots) {
      orb(b.x, 0.82, b.z, 0.18, '#e0ffff')
      shine(b.x, 0.82, b.z, 1.17, '#11eaff')
      for (let j = 1; j <= 7; j++)
        orb(b.x - b.vx * j * 0.008, 0.82, b.z - b.vz * j * 0.008, 0.134 - j * 0.016, '#52faff')
    }
    for (let i = 0; i < s.stats.read('wisp'); i++) {
      const p = orbit(s, i)
      orb(p.x, 0.68, p.z, 0.21, '#fff095')
      shine(p.x, 0.68, p.z, 1.28, '#ff8526')
      for (let j = 0; j < 6; j++)
        sparkle(p.x + Math.sin(j + t * 7) * 0.105, 0.82 + j * 0.048, p.z, 0.119 - j * 0.018, '#ff892c')
    }
    for (let i = 0; i < 135; i++) {
      const x = cx + ((hash(i, 1, 915) * 32 - cx + 80) % 32) - 16 + Math.sin(0.46 * t + i),
        z = cz + ((hash(i, 2, 356) * 28 - cz + 70) % 28) - 14
      const y = 1.4 + Math.sin(i * 2.7 + t * 0.85),
        size = 0.038 * (0.56 + 0.44 * Math.sin(t * 2 + i))
      sparkle(x, y, z, size, '#ffffb3', 0, 0, t, size * 1.7)
      shine(x, y, z, size * 11, '#935325')
    }
    for (const batch of batches) {
      batch.instanceMatrix.needsUpdate = true
      if (batch.instanceColor) batch.instanceColor.needsUpdate = true
    }
    renderer.render(scene, camera)
  }
  return {
    draw,
    reset() {
      bursts.length = 0
    },
    dispose() {
      window.removeEventListener('resize', resize)
      renderer.dispose()
    },
    screen(p: Point) {
      const v = new T.Vector3(p.x, 1.3, p.z).project(camera)
      return { x: ((1 + v.x) * innerWidth) / 2, y: ((1 - v.y) * innerHeight) / 2 }
    },
  }
}
