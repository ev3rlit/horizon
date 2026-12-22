import * as T from 'three'
import type { WorldHandle, WorldHost, WorldInspection, WorldView } from 'everlight-engine/worlds'
import { citadel, plinth, sky } from './arena.js'
import { forge, knight } from './knight.js'
import { clamp, random, smooth, tau, textile } from './geometry.js'

export type Asset = ReturnType<typeof forge> | T.DataTexture
const counters = () => ({ knight: 0, cloth: 0, buffers: 0, stages: 0, targets: 0, devices: 0 })
export function assetHost() {
  const created = counters(),
    released = counters()
  const host: WorldHost<Asset> = {
    async load(id) {
      if (id === 'cloth') {
        const value = textile()
        created.cloth++
        return {
          value,
          release() {
            value.dispose()
            released.cloth++
          },
        }
      }
      if (id !== 'knight') throw Error('Unknown asset ' + id)
      const value = forge()
      created.knight++
      created.buffers += Object.keys(value).length
      return {
        value,
        release() {
          for (const geometry of Object.values(value)) {
            geometry.dispose()
            released.buffers++
          }
          released.knight++
        },
      }
    },
  }
  return { created, released, host }
}

function stage(assets: ReadonlyMap<string, Asset>, preview: boolean) {
  const kit = assets.get('knight'),
    fabric = assets.get('cloth')
  if (!kit || kit instanceof T.Texture || !(fabric instanceof T.DataTexture))
    throw Error('Missing knight or cloth')
  const scene = new T.Scene()
  const backdrop = preview ? null : sky()
  scene.background = backdrop
  if (!preview) scene.fog = new T.FogExp2('#f6c79f', 0.044)
  const floor = new T.Mesh(
    preview ? plinth() : citadel(),
    new T.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92 }),
  )
  scene.add(floor)
  const sun = new T.DirectionalLight('#ffdeb1', preview ? 2.52 : 2.2)
  sun.position.set(-3, 6, 4)
  const edge = new T.DirectionalLight(preview ? '#7eeeff' : '#ffd680', preview ? 3.44 : 2.5)
  edge.position.set(4, 3, -5)
  scene.add(new T.HemisphereLight('#d8edff', preview ? '#8e979d' : '#c198a0', 1.43), sun, edge)
  const hero = knight(scene, kit, fabric)
  const enemy = preview ? null : knight(scene, kit, fabric, true)
  const shadowShape = new T.CircleGeometry(1, 22)
  const shade = new T.MeshBasicMaterial({
    color: '#271e33',
    transparent: true,
    opacity: 0.4,
    depthWrite: false,
  })
  function shadow() {
    const s = new T.Mesh(shadowShape, shade)
    s.rotation.x = -Math.PI / 2
    s.scale.set(0.591, 0.282, 1)
    s.position.y = preview ? 0.013 : 0.051
    scene.add(s)
    return s
  }
  const left = shadow(),
    right = enemy ? shadow() : null
  const sparks = new T.BufferGeometry(),
    rand = random(21)
  const offsets = Array.from({ length: preview ? 65 : 171 }, () => [rand(), rand(), rand()])
  const particles = new T.Float32BufferAttribute(new Float32Array(offsets.length * 3), 3)
  sparks.setAttribute('position', particles)
  const points = new T.Points(
    sparks,
    new T.PointsMaterial({
      size: preview ? 0.013 : 0.027,
      transparent: true,
      opacity: 0.84,
      color: '#f9d17d',
      depthWrite: false,
    }),
  )
  points.frustumCulled = false
  scene.add(points)
  let last = -1
  function update({ time, values }: WorldInspection) {
    if (last === time) return
    last = time
    const helm = values['Knight.helm']
    const progress = (time + 1.89) % 2
    const crush = smooth((progress - 1.65) / 0.22) * (1 - smooth((progress - 1.87) / 0.129))
    const counter = smooth((progress - 0.16) / 0.25) * (1 - smooth((progress - 0.41) / 0.37))
    if (preview) {
      hero.root.rotation.y = 0.29 + Math.sin(time * 0.68) * 0.13
      hero.pose(time, helm, true)
    } else {
      hero.root.position.set(-1.27 + 0.51 * crush + 0.065 * Math.sin(time * 2), 0.04, 0.14)
      hero.root.rotation.y = 1.046 - 0.16 * crush
      hero.pose(time, helm, false, crush, counter)
      left.position.x = hero.root.position.x - 0.114
      left.position.z = 0.06
      enemy!.root.position.set(1.29 - 0.534 * counter, 0.04, -0.125)
      enemy!.root.rotation.y = -1.062 + 0.16 * counter
      enemy!.pose(time + 0.223, 3, false, counter, crush)
      right!.position.x = enemy!.root.position.x - 0.15
      right!.position.z = -0.18
    }
    offsets.forEach(([x, y, z], i) => {
      const t = (y + time * 0.06) % 1
      const r = preview ? 3.9 : 11
      particles.setXYZ(
        i,
        (x - 0.5) * r + Math.sin(time + x * 13) * 0.12,
        t * (preview ? 3.3 : 4.3),
        (z - 0.57) * r * 0.74,
      )
    })
    particles.needsUpdate = true
  }
  return {
    scene,
    update,
    users: 0,
    dispose() {
      hero.dispose()
      enemy?.dispose()
      floor.geometry.dispose()
      floor.material.dispose()
      backdrop?.dispose()
      shadowShape.dispose()
      shade.dispose()
      sparks.dispose()
      points.material.dispose()
      scene.clear()
    },
  }
}

export function renderer(canvas: HTMLCanvasElement, assets: ReturnType<typeof assetHost>) {
  const gpu = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  })
  assets.created.devices++
  gpu.setClearColor(0x000000, 0)
  gpu.autoClear = false
  gpu.info.autoReset = false
  const stages = new Map<WorldHandle, ReturnType<typeof stage>>()
  const screen = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 2)
  screen.position.z = 1
  const quad = new T.PlaneGeometry(2, 2)
  let width = 0,
    height = 0,
    ratio = 1
  function begin() {
    const dpr = Math.min(1.65, window.devicePixelRatio)
    if (width !== canvas.clientWidth || height !== canvas.clientHeight || dpr !== ratio) {
      width = canvas.clientWidth
      height = canvas.clientHeight
      ratio = dpr
      gpu.setPixelRatio(ratio)
      gpu.setSize(width, height, false)
    }
    gpu.info.reset()
    gpu.setScissorTest(false)
    gpu.clear()
  }
  function mount(element: HTMLElement) {
    return (models: ReadonlyMap<string, Asset>, view: WorldView) => {
      const preview = view.camera === 'portrait',
        overhead = view.camera === 'watchtower'
      let world = stages.get(view.world)
      if (!world) {
        world = stage(models, preview)
        stages.set(view.world, world)
        assets.created.stages++
      }
      world.users++
      const camera = new T.PerspectiveCamera(preview ? 31 : 38, 1, 0.06, 120)
      const target = view.target === 'texture' ? new T.WebGLRenderTarget(4, 4, { samples: 2 }) : null
      const plane = target
        ? new T.Mesh(
            quad,
            new T.MeshBasicMaterial({
              map: target.texture,
              transparent: true,
              depthTest: false,
              depthWrite: false,
            }),
          )
        : null
      if (target) assets.created.targets++
      return {
        draw(frame: WorldInspection) {
          const rect = element.getBoundingClientRect()
          const w = Math.round(rect.width),
            h = Math.round(rect.height)
          if (w < 1 || h < 1 || rect.top > height || rect.bottom < 0) return
          world.update(frame)
          camera.aspect = w / h
          camera.updateProjectionMatrix()
          if (preview) {
            camera.position.set(0.09, 1.67, Math.max(6.02, 4.25 / camera.aspect))
            camera.lookAt(0, 1.14, 0)
          } else if (overhead) {
            camera.position.set(2.15, 6.5, 4.4)
            camera.lookAt(0, 0.56, 0)
          } else {
            const zoom = Math.max(7.15, 8.27 / camera.aspect)
            camera.position.set(0.32, 2.49, zoom)
            camera.lookAt(0, 1.02, 0)
          }
          const left = Math.round(rect.left),
            bottom = height - Math.round(rect.bottom)
          function place() {
            gpu.setViewport(left, bottom, w, h)
            gpu.setScissor(left, bottom, w, h)
            gpu.setScissorTest(true)
          }
          if (target && plane) {
            target.setSize(Math.round(w * ratio), Math.round(h * ratio))
            gpu.setRenderTarget(target)
            gpu.clear()
            gpu.render(world.scene, camera)
            gpu.setRenderTarget(null)
            place()
            gpu.render(plane, screen)
          } else {
            place()
            gpu.clear()
            gpu.render(world.scene, camera)
          }
        },
        dispose() {
          if (target) {
            target.dispose()
            plane?.material.dispose()
            assets.released.targets++
          }
          if (--world.users === 0) {
            world.dispose()
            stages.delete(view.world)
            assets.released.stages++
          }
        },
      }
    }
  }
  const gl = gpu.getContext(),
    ext = gl.getExtension('WEBGL_debug_renderer_info')
  const device = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
  return {
    begin,
    mount,
    device,
    info: () => ({
      draws: gpu.info.render.calls,
      triangles: gpu.info.render.triangles,
      ...gpu.info.memory,
    }),
    dispose() {
      quad.dispose()
      gpu.dispose()
      assets.released.devices++
    },
  }
}

/** A second rendering backend consumes the same observed battle state. */
export function tactical(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!
  return {
    draw({ time, values }: WorldInspection) {
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        r = Math.min(w * 0.397, h * 0.35)
      if (!w || !h) return
      if (canvas.width !== w * 2 || canvas.height !== h * 2) {
        canvas.width = w * 2
        canvas.height = h * 2
      }
      ctx.setTransform(2, 0, 0, 2, 0, 0)
      const sky = ctx.createLinearGradient(0, 0, w, h)
      sky.addColorStop(0, '#344858')
      sky.addColorStop(1, '#091722')
      ctx.fillStyle = sky
      ctx.fillRect(0, 0, w, h)
      ctx.translate(w / 2, h * 0.466)
      ctx.strokeStyle = '#96aca41c'
      ctx.lineWidth = 1
      for (let x = -widthInCells(w); x <= widthInCells(w); x++) {
        ctx.beginPath()
        ctx.moveTo(x * 34, -h)
        ctx.lineTo(x * 34, h)
        ctx.stroke()
      }
      for (let y = -widthInCells(h); y <= widthInCells(h); y++) {
        ctx.beginPath()
        ctx.moveTo(-w, y * 34)
        ctx.lineTo(w, y * 34)
        ctx.stroke()
      }
      const ring = (x: number, y: number, size: number, color: string, fill = false) => {
        ctx.beginPath()
        ctx.arc(x, y, size, 0, tau)
        ctx.strokeStyle = color
        ctx.fillStyle = color
        fill ? ctx.fill() : ctx.stroke()
      }
      for (let s = 1; s <= 5; s++) ring(0, 0, (r * s) / 5, '#d1ae723f')
      for (let i = 0; i < 40; i++) {
        const a = (tau * i) / 40
        ctx.save()
        ctx.rotate(a)
        ctx.fillStyle = i % 10 === 0 ? '#f8c578' : '#aba087'
        ctx.fillRect(-1, -r, 2, i % 5 === 0 ? 13 : 5)
        ctx.restore()
      }
      for (const side of [-1, 1]) {
        const t = time + (side < 0 ? 0 : 1),
          pulse = clamp(Math.cos(t * Math.PI) * 4 - 3)
        const x = side * r * (0.428 - 0.21 * pulse),
          y = Math.sin(time * 2) * 5
        const tint = side < 0 ? '#7bddd0' : '#ef8265'
        ring(x, y, r * 0.243, tint + '33', true)
        ring(x, y, r * 0.156, tint, true)
        ring(x, y, r * 0.133, '#17252e', true)
        ctx.fillStyle = tint
        ctx.textAlign = 'center'
        ctx.font = 'bold ' + Math.round(r * 0.095) + 'px sans-serif'
        ctx.fillText(String(side < 0 ? values['Knight.hp'] : values['Knight.foe']), x, y + r * 0.031)
        ctx.font = 'bold 14px sans-serif'
        ctx.fillText(side < 0 ? '수호 기사' : '잿빛 기사', x, y + r * 0.3)
      }
    },
    dispose() {
      ctx.clearRect(-canvas.width, -canvas.height, canvas.width * 2, canvas.height * 2)
    },
  }
}
function widthInCells(size: number) {
  return Math.ceil(size / 34)
}
