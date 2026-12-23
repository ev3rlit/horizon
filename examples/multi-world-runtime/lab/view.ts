import * as T from 'three'
import { Facets, random } from '../geometry'
import { cottage, mesh, pine, supplies } from './models'
import { citizen } from './people'
import { terrain } from './terrain'
import { colors, hz, sites, sources, X, Z } from './settlement'
import type { Branch } from './laboratory'

export function villageView(canvas: HTMLCanvasElement, select: (index: number) => void) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const scene = new T.Scene()
  scene.background = new T.Color('#97c9d1')
  scene.fog = new T.FogExp2('#bbdbed', 0.006)
  scene.add(new T.HemisphereLight('#fff6ed', '#e2c9de', 1.55))
  const sun = new T.DirectionalLight('#fff0c8', 2.48)
  sun.position.set(-14, 24, 9)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 21, bottom: -21, near: 0.5, far: 65 })
  sun.shadow.bias = -0.00025
  sun.shadow.normalBias = 0.025
  scene.add(sun)
  const ground = terrain(scene)
  const people = colors.map((_, i) => citizen(i))
  for (const p of people) scene.add(p.root)
  const plots = sites.map(({ lot }, i) => {
    const stages = [0, 1, 2, 3].map((stage) => cottage(stage, [0, 1, 2, 0][i]))
    for (const m of stages) {
      m.position.set(X(lot) * 2, 0, Z(lot) * 2)
      scene.add(m)
    }
    return stages
  })
  const rand = random(491)
  const resources = sources.map(({ at, kind }, i) => {
    const x = X(at) * 2,
      z = Z(at) * 2
    const pile = supplies(kind)
    pile.position.set(x + 0.33, 0.03, z + 0.36)
    const fruit = new Facets()
    for (let n = 0; n < 15; n++)
      fruit.gem(
        '#f33937',
        [rand() * 1.46 - 0.73, 0.81 + rand() * 0.16, 0.21 + rand() * 0.55],
        [0.084, 0.09, 0.081],
      )
    const item = kind === 1 ? pine(i % 4 === 3 ? 2 : i % 2) : mesh(fruit)
    if (kind === 1) {
      item.position.set(x - 0.48, 0, z - 0.34)
      item.scale.setScalar(0.7 + rand() * 0.26)
    } else item.position.set(x, 0, z)
    scene.add(item, pile)
    return { item, pile, kind }
  })
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 110)
  const target = new T.Vector3(),
    focus = new T.Vector3(),
    axis = new T.Vector3()
  let yaw = 0.21,
    pitch = 0.76,
    zoom = 1,
    follow = false,
    span = 22
  const hits: { x: number; y: number; r: number; id: number }[] = []
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75, Math.sqrt(2700000 / (w * h))))
    renderer.setSize(w, h, false)
  }
  resize()
  window.addEventListener('resize', resize)
  const abort = new AbortController(),
    { signal } = abort
  let drag: { x: number; y: number; startX: number; startY: number; pan: boolean } | undefined
  function magnify(scale: number) {
    zoom = Math.min(3.5, Math.max(0.72, zoom * scale))
  }
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      magnify(Math.exp(-e.deltaY * 0.0011))
    },
    { passive: false, signal },
  )
  canvas.addEventListener('contextmenu', (e) => e.preventDefault(), { signal })
  const fingers = new Map<number, T.Vector2>()
  const gap = () => {
    const [a, b] = [...fingers.values()]
    return a.distanceTo(b)
  }
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      canvas.setPointerCapture(e.pointerId)
      fingers.set(e.pointerId, new T.Vector2(e.clientX, e.clientY))
      drag =
        fingers.size === 1
          ? {
              x: e.clientX,
              y: e.clientY,
              startX: e.clientX,
              startY: e.clientY,
              pan: e.button === 2 || e.shiftKey,
            }
          : undefined
    },
    { signal },
  )
  canvas.addEventListener(
    'pointermove',
    (e) => {
      const finger = fingers.get(e.pointerId)
      if (!finger) return
      const old = fingers.size === 2 ? gap() : 0
      finger.set(e.clientX, e.clientY)
      if (old > 0) magnify(gap() / old)
      if (!drag) return
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y
      if (drag.pan) {
        follow = false
        const k = span / canvas.clientHeight
        target.x = T.MathUtils.clamp(target.x - k * (dx * Math.cos(yaw) + dy * Math.sin(yaw)), -13, 13)
        target.z = T.MathUtils.clamp(target.z + k * (dx * Math.sin(yaw) - dy * Math.cos(yaw)), -9, 9)
      } else {
        yaw -= dx * 0.006
        pitch = T.MathUtils.clamp(pitch + dy * 0.005, 0.42, 1.42)
      }
      drag.x = e.clientX
      drag.y = e.clientY
    },
    { signal },
  )
  canvas.addEventListener(
    'pointerup',
    (e) => {
      if (drag && !drag.pan && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 6) {
        const hit = hits
          .filter((p) => Math.hypot(p.x - e.clientX, p.y - e.clientY) < p.r)
          .sort(
            (a, b) =>
              Math.hypot(a.x - e.clientX, a.y - e.clientY) -
              Math.hypot(b.x - e.clientX, b.y - e.clientY),
          )[0]
        if (hit) select(hit.id)
      }
    },
    { signal },
  )
  canvas.addEventListener(
    'lostpointercapture',
    (e) => {
      fingers.delete(e.pointerId)
      drag = undefined
    },
    { signal },
  )
  function render(branches: Branch[], person: number, fraction: number) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    const stacked = w < 720 && branches.length > 1
    const width = stacked ? w : Math.floor(w / branches.length),
      height = stacked ? Math.floor(h / 2) : h
    if (!width || !height) return
    const aspect = width / height
    span = Math.max(20, 31 / aspect) / zoom
    if (aspect < 1) span = Math.min(span, 34 / zoom)
    camera.left = (-span * aspect) / 2
    camera.right = -camera.left
    camera.top = span / 2
    camera.bottom = -camera.top
    camera.updateProjectionMatrix()
    renderer.setScissorTest(true)
    hits.length = 0
    const bounds = canvas.getBoundingClientRect()
    for (const [index, b] of branches.entries()) {
      const left = stacked ? 0 : index * width,
        top = stacked ? index * height : 0
      const tick = b.tick + (b.paused ? 0 : fraction)
      ground(b.state.traffic, tick / hz)
      b.state.people.forEach((p, i) => people[i].draw(p, tick, person === i))
      resources.forEach(({ item, pile, kind }, i) => {
        const patch = b.state.patches[i]
        item.visible = kind !== 2 && !patch.ready
        pile.visible = patch.pile > 0
      })
      plots.forEach((stages, i) =>
        stages.forEach((mesh, s) => (mesh.visible = b.state.plots[i].stage === s)),
      )
      if (follow && person >= 0) focus.copy(people[person].root.position)
      else focus.copy(target)
      camera.position
        .set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
        .multiplyScalar(41)
        .add(focus)
      camera.lookAt(focus)
      camera.updateMatrixWorld()
      people.forEach(({ root }, id) => {
        axis.copy(root.position)
        axis.y += 1
        axis.project(camera)
        hits.push({
          x: bounds.left + left + ((1 + axis.x) * width) / 2,
          y: bounds.top + top + ((1 - axis.y) * height) / 2,
          r: Math.max(18, (height / span) * 1.12),
          id,
        })
      })
      renderer.setViewport(left, h - height - top, width, height)
      renderer.setScissor(left, h - height - top, width, height)
      renderer.render(scene, camera)
    }
    renderer.setScissorTest(false)
  }
  function reset() {
    follow = false
    yaw = 0.21
    pitch = 0.76
    zoom = 1
    target.set(0, 0, 0)
  }
  function dispose() {
    abort.abort()
    window.removeEventListener('resize', resize)
    scene.traverse((obj) => {
      if (obj instanceof T.InstancedMesh) obj.dispose()
      if (obj instanceof T.Mesh) {
        obj.geometry.dispose()
        obj.material.map?.dispose()
        obj.material.dispose()
      }
    })
    sun.shadow.dispose()
    renderer.dispose()
  }
  return {
    render,
    reset,
    dispose,
    magnify,
    resize,
    get following() {
      return follow
    },
    track(on: boolean) {
      follow = on
      zoom = on ? 2.45 : 1
    },
  }
}
