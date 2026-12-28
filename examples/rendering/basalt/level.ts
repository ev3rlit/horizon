/** @module Mount the volcanic island in a standalone canvas or an editor viewport. */
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { displayTrace } from '@everlight/rendering/device'
import { timeline } from '../demos/profile'
import { survey, vantage, clamp, views, footing } from './island'
import { basalt } from './scene'
import { materials } from './materials'

export const plumeHeight = { min: 0.65, initial: 1, max: 1.4 } as const
export type Options = {
  api?: 'webgpu' | 'webgl2'
  h?: 1080 | 2160
  view?: number
  time?: number
  paused?: boolean
  wind?: boolean
  profile?: boolean
  controls?: boolean
  heightScale?: number
  onError?: (error: unknown) => void
}

/** Open an independent native-resolution view. Dispose before reusing the canvas. */
export async function mountBasalt(canvas: HTMLCanvasElement, options: Options = {}) {
  const api = options.api ?? ('gpu' in navigator ? 'webgpu' : 'webgl2')
  const h = options.h ?? 1080
  canvas.width = (h * 16) / 9
  canvas.height = h
  const trace = displayTrace()
  const meter = timeline()
  const config = { canvas, onTiming: trace.observe, timingCapacity: 16 }
  const device = api === 'webgpu' ? await createWebGPUDevice(config) : await createWebGL2Device(config)
  const stop = new AbortController()
  const { signal } = stop
  let raf = 0
  let closeScene = () => {}
  function dispose() {
    if (signal.aborted) return
    stop.abort()
    cancelAnimationFrame(raf)
    trace.close()
    closeScene()
    device.dispose()
  }
  try {
    const images = await materials()
    const island = survey()
    const scene = basalt(island)
    const walk = footing(island)
    const renderer = scene.mount(device, images)
    closeScene = () => renderer.dispose()
    const keys = new Set<string>()
    const t0 = clamp(options.time || 0, 0, 3600)
    const heightValue = (n: number) =>
      clamp(Number.isFinite(n) ? n : plumeHeight.initial, plumeHeight.min, plumeHeight.max)
    const state = {
      api,
      h,
      view: 1,
      time: t0,
      paused: options.paused ?? false,
      wind: options.wind ?? true,
      profile: options.profile ?? false,
      heightScale: heightValue(options.heightScale ?? plumeHeight.initial),
      frame: 0,
      fps: 0,
      p95: 0,
      cpu: 0,
      gpu: null as number | null,
      gpuSamples: 0,
      draws: 0,
      triangles: 0,
      instances: 0,
      rocks: island.rockCount,
      plumes: island.plumes,
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      pitch: 0,
      auto: false,
    }
    let pose = vantage(1),
      cut = true,
      dirty = true
    function setView(n: number) {
      state.view = views[n - 1] ? n : 1
      state.time = t0
      state.auto = state.view === 4
      pose = vantage(state.view, t0)
      cut = dirty = true
      meter.reset()
    }
    function setPaused(on: boolean) {
      state.paused = on
      meter.reset()
      dirty = true
    }
    function setWind(on: boolean) {
      state.wind = on
      dirty = true
    }
    function setHeight(scale: number) {
      state.heightScale = heightValue(scale)
      dirty = true
    }
    function setProfile(on: boolean) {
      state.profile = on
      dirty = true
    }
    function getState() {
      return { ...state }
    }
    setView(options.view ?? 1)
    const camera = () => scene.cameraAt(pose, state.time, state.wind, state.heightScale)
    const view = await renderer.view({ ...scene.view, camera: camera(), size: [canvas.width, h] })
    let dragging: number | undefined
    const movement = [
      'KeyW',
      'KeyA',
      'KeyS',
      'KeyD',
      'KeyQ',
      'KeyE',
      'ShiftLeft',
      'ShiftRight',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
    ]
    if (options.controls !== false) {
      window.addEventListener(
        'keydown',
        (e) => {
          if (
            e.altKey ||
            e.ctrlKey ||
            e.metaKey ||
            (e.target instanceof Element && e.target.closest('input,select,textarea,[contenteditable]'))
          )
            return
          if (movement.includes(e.code)) {
            keys.add(e.code)
            e.preventDefault()
            return
          }
          if (e.repeat) return
          if (/^(Digit|Numpad)[1-4]$/.test(e.code)) setView(Number(e.code.at(-1)))
          else if (e.code === 'Space') setPaused(!state.paused)
          else if (e.code === 'KeyB') setWind(!state.wind)
          else if (e.code === 'KeyP') setProfile(!state.profile)
          else if (e.code === 'KeyR') setView(state.view)
          else return
          e.preventDefault()
        },
        { signal },
      )
      window.addEventListener('keyup', (e) => keys.delete(e.code), { signal })
      window.addEventListener(
        'blur',
        () => {
          keys.clear()
          dragging = undefined
        },
        { signal },
      )
      canvas.addEventListener(
        'pointerdown',
        (e) => {
          canvas.focus({ preventScroll: true })
          canvas.setPointerCapture(e.pointerId)
          dragging = e.pointerId
        },
        { signal },
      )
      canvas.addEventListener(
        'lostpointercapture',
        () => {
          dragging = undefined
        },
        { signal },
      )
      canvas.addEventListener(
        'pointermove',
        (e) => {
          if (e.pointerId !== dragging) return
          state.auto = false
          pose.yaw += e.movementX * 0.003
          pose.pitch = clamp(pose.pitch - e.movementY * 0.003, -1.47, 1.47)
          dirty = true
        },
        { signal },
      )
      canvas.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault()
          state.auto = false
          walk.step(pose, 0, 0, pose.height * Math.expm1(-e.deltaY * 0.0016))
          dirty = true
        },
        { signal, passive: false },
      )
    }
    function advance(dt: number) {
      if (!state.paused) {
        state.time += dt
        dirty = true
      }
      const down = (key: string) => Number(keys.has(key))
      if (!keys.size) {
        if (state.auto) pose = vantage(4, state.time)
        return
      }
      dirty = true
      state.auto = false
      const speed = (down('ShiftLeft') || down('ShiftRight') ? 10 : 2.9) * dt
      const a = down('KeyW') - down('KeyS'),
        b = down('KeyD') - down('KeyA')
      const step = speed / Math.max(1, Math.hypot(a, b))
      pose.yaw += (down('ArrowRight') - down('ArrowLeft')) * dt * 1.2
      pose.pitch = clamp(pose.pitch + (down('ArrowUp') - down('ArrowDown')) * dt, -1.47, 1.47)
      walk.step(
        pose,
        step * (Math.sin(pose.yaw) * a + Math.cos(pose.yaw) * b),
        step * (Math.cos(pose.yaw) * a - Math.sin(pose.yaw) * b),
        (down('KeyE') - down('KeyQ')) * speed,
      )
    }
    let previous = 0,
      lastMeter = -Infinity
    async function step(now: number) {
      if (signal.aborted) return
      const start = performance.now()
      const dt = previous ? Math.min(0.1, (now - previous) / 1000) : 0
      previous = now
      advance(dt)
      if (!dirty) {
        raf = requestAnimationFrame(tick)
        return
      }
      dirty = false
      const lens = camera()
      await view.update({ camera: lens, jitter: false })
      if (signal.aborted) return
      view.render({ time: state.time, delta: dt, cut })
      const report = view.inspect()
      const { frame, submission, metrics } = report
      const cost =
        submission === undefined ? undefined : trace.accept(frame, [{ submission, view: report.id }])
      meter.record({ now, cpu: performance.now() - start, wait: 0, cost, report })
      if (now - lastMeter > 260 || cut) {
        const { summary } = meter.read()
        if (summary) {
          const { fps, p95, cpu, gpu, gpuSamples } = summary
          Object.assign(state, { fps, p95, cpu, gpu, gpuSamples })
        }
        lastMeter = now
      }
      cut = false
      state.frame++
      const { x, z, yaw, pitch } = pose
      const y = lens.position[1]
      Object.assign(state, {
        x,
        y,
        z,
        yaw,
        pitch,
        instances: scene.visible.count(),
        draws: metrics['render.draw.calls'],
        triangles: metrics['render.geometry.triangles'],
      })
      const status = {
        ...state,
        ready: 1,
        demo: 'D22',
        gpu: state.gpu ?? '',
        frames: state.frame,
        eye: [x, y, z].join(','),
        size: report.renderSize.join('x'),
        wind: Number(state.wind),
        paused: Number(state.paused),
        profile: Number(state.profile),
      }
      Object.assign(canvas.dataset, status)
      canvas.dispatchEvent(new CustomEvent('basalt:frame', { detail: getState() }))
      raf = requestAnimationFrame(tick)
    }
    function tick(now: number) {
      step(now).catch((error) => {
        dispose()
        canvas.dataset.error = String(error)
        options.onError?.(error)
      })
    }
    raf = requestAnimationFrame(tick)
    return { dispose, getState, setView, setPaused, setWind, setHeight, setProfile }
  } catch (error) {
    dispose()
    throw error
  }
}
