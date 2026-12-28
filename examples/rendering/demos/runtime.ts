import { farComparison, comparisonSize } from './far'
import { displayTrace } from '@everlight/rendering/device'
import { loadScans } from './scanned'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { code } from './gallery'
import { player } from './player'
import type { Demo, Input } from './spec'
import { explore } from './walk'
import type { ProfilePanel } from './profile-panel'
import { gestures } from './gestures'
import { api, busy, panel, pass, pauseIcon, q, size } from './hud'

type Tick = Pick<Input, 'dt' | 'action' | 'pointer' | 'look' | 'zoom'> & { keys: string[] }
type Options = {
  profiler: ProfilePanel
  signal: AbortSignal
  scans: boolean
  sunset: boolean
  actions: string[]
  runAction: (index: number) => void
  fail: (error: unknown) => void
}

// Preserve the pixel budget across rotation. D04 divides the surface into two equal views.
export function viewport(): [number, number] {
  const base = parseInt(size.value)
  const aspect = Math.max(1, innerWidth) / Math.max(1, innerHeight)
  const longest = base === 2160 ? 3840 : 2560
  const h = Math.min(longest, longest / aspect, Math.sqrt((base * base * 16) / 9 / aspect))
  return [Math.max(2, 2 * Math.round((h * aspect) / 2)), Math.max(2, Math.round(h))]
}

export async function renderDemo(demo: Demo, options: Options) {
  const { signal, scans, sunset, actions, runAction, fail, profiler } = options
  const backend = api.value
  const requested = new URLSearchParams(location.search).get('vg')
  const path = requested === 'gpu' || requested === 'cpu' ? requested : 'hybrid'
  const [shade, landscape] = await Promise.all([
    loadScans(demo.id, scans),
    demo.id === 1 && scans
      ? import('./outcrop').then((m) => m.outcrop(signal, path))
      : Promise.resolve(undefined),
  ])
  if (signal.aborted) return
  if (sunset) actions.unshift(demo.actions[8])
  const compare = farComparison(demo.id, new URLSearchParams(location.search))
  const dimensions = () => (compare ? comparisonSize(parseInt(size.value)) : viewport())
  let [w, h] = dimensions()
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.ariaLabel = demo.title
  // Keep client geometry identical to the displayed image for picking on non-16:9 screens.
  if (compare) {
    canvas.style.width = 'min(100vw, 177.777778vh)'
    canvas.style.height = 'min(100vh, 56.25vw)'
    canvas.style.margin = 'auto'
  }
  q('#screen').replaceChildren(canvas)
  const trace = displayTrace()
  signal.addEventListener('abort', () => trace.close(), { once: true })
  const device = await (backend === 'webgpu'
    ? createWebGPUDevice({ canvas, onTiming: trace.observe })
    : createWebGL2Device({ canvas, onTiming: trace.observe }))
  if (signal.aborted) {
    device.dispose()
    return
  }
  const createPlayer = () =>
    player(device, [w, h], undefined, parseInt(size.value) >= 1080, trace, compare ? demo.id : undefined)
  let stage = createPlayer(),
    step = explore(demo),
    clock = 0,
    last = 0,
    completed = 0,
    capture = false,
    display: string | undefined,
    restart = false
  const ticks: Tick[] = [],
    intervals: number[] = [],
    events: unknown[] = []
  let metrics = '',
    paused = false,
    playback: Tick[] | undefined,
    cursor = 0
  const pointers: Input['pointer'][] = []
  const input = gestures(canvas, signal, (pointer) => {
    if (!playback) pointers.push(pointer)
  })
  const interact = q('#interact')
  let offered: string | undefined
  interact.addEventListener(
    'click',
    () => {
      if (offered) actions.push(offered)
    },
    { signal },
  )
  const pause = (value: boolean) => {
    if (!value && paused) profiler.reset()
    paused = value
    pauseIcon(value)
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.metaKey || e.altKey || e.ctrlKey || e.target instanceof HTMLSelectElement) return
      if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault()
      input.keys.add(e.code)
      if (e.repeat) return
      if (e.code === 'KeyP' || e.code === 'Space') pause(!paused)
      if (e.code === 'KeyR') q('#reset').click()
    },
    { signal },
  )
  window.addEventListener('keyup', (e) => input.keys.delete(e.code), { signal })
  window.addEventListener(
    'blur',
    () => {
      input.clear()
      last = 0
    },
    { signal },
  )
  let resize = 0,
    changed = false
  window.addEventListener(
    'resize',
    () => {
      clearTimeout(resize)
      resize = window.setTimeout(() => {
        changed = true
      }, 140)
    },
    { signal },
  )
  q('#pause').addEventListener('click', () => pause(!paused), { signal })
  pass.addEventListener(
    'change',
    () => {
      display = pass.value
      pass.blur()
    },
    { signal },
  )
  function download(data: string, ext: string) {
    const a = document.createElement('a')
    a.download = code(demo.id) + '-' + backend + '-' + ticks.length + '.' + ext
    a.href = data
    a.click()
  }
  q('#snap').addEventListener(
    'click',
    () => {
      capture = true
    },
    { signal },
  )
  q('#replay').addEventListener(
    'click',
    () => {
      if (ticks.length && !playback) restart = true
    },
    { signal },
  )
  q('#save').addEventListener(
    'click',
    () => {
      const json = {
        version: 1,
        id: code(demo.id),
        api: backend,
        platform: navigator.userAgent,
        size: [w, h],
        ticks,
        intervals,
        events,
      }
      const url = URL.createObjectURL(new Blob([JSON.stringify(json)], { type: 'application/json' }))
      download(url, 'json')
      setTimeout(() => URL.revokeObjectURL(url), 1500)
    },
    { signal },
  )
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('#controls button'))
  let previous: number[] = []
  let focus = demo.id === 14 ? 1 : 0
  function gamepad() {
    const pad = navigator.getGamepads?.().find((p) => p?.connected)
    const pressed = pad?.buttons.flatMap((b, i) => (b.pressed ? [i] : [])) ?? []
    const edge = (id: number) => pressed.includes(id) && !previous.includes(id)
    if (pad && !playback) {
      const direction = Number(edge(15) || edge(13)) - Number(edge(14) || edge(12))
      focus = (focus + direction + buttons.length) % buttons.length
      if (direction) panel(q('#actions'))
      if (edge(0)) runAction(focus)
      if (direction || edge(0) || !buttons[focus].classList.contains('gamepad'))
        buttons.forEach((b, i) => b.classList.toggle('gamepad', i === focus))
    } else buttons[focus]?.classList.remove('gamepad')
    previous = pressed
  }
  const pendingFrames: Promise<void>[] = []
  let loading = false
  let stopped = false
  const play = async (now: number) => {
    const start = performance.now()
    gamepad()

    let redraw = false
    if (changed || restart) {
      changed = false
      const [width, height] = dimensions()
      if (restart || width !== w || height !== h) {
        await device.idle()
        pendingFrames.length = 0
        if (signal.aborted) return
        stage.close()
        device.resize(width, height)
        w = width
        h = height
        stage = createPlayer()
        redraw = true
        last = 0
      }
    }
    if (restart) {
      restart = false
      pause(false)
      step = explore(demo)
      input.clear()
      clock = last = cursor = 0
      playback = ticks.slice()
      display = ''
    }
    if (playback) {
      actions.length = pointers.length = 0
      input.clear()
    }
    if (
      paused &&
      !loading &&
      !redraw &&
      !input.changed &&
      !pointers.length &&
      !actions.length &&
      display === undefined &&
      !capture &&
      completed
    ) {
      last = 0
      return
    }
    const elapsed = last ? now - last : 0
    last = now
    const tick: Tick = playback?.[cursor++] ?? {
      dt: paused ? 0 : Math.min(0.1, elapsed / 1000),
      ...input.read(),
      ...(actions.length ? { action: actions.shift() } : {}),
      ...(pointers.length ? { pointer: pointers.shift() } : {}),
    }
    clock += tick.dt
    const initial = shade(step({ ...tick, time: clock, keys: new Set(tick.keys) }))
    const value = landscape ? landscape(initial) : initial
    if (display !== undefined) {
      await stage.show(display)
      display = undefined
    }
    const { report, cost, ...result } = await stage.frame(value, clock, tick.dt)
    loading = !!result.geometry?.pending || result.geometry?.feedbackFrame === -1
    if (result.rebuild) profiler.reset()
    if (signal.aborted) return
    const available = playback ? undefined : value.interaction
    if (available !== offered) {
      offered = available
      interact.hidden = !offered
      if (offered) interact.ariaLabel = offered
    }
    if (result.rebuild) {
      pass.replaceChildren(
        new Option('최종 화면', ''),
        ...result.views.map((name) => new Option(name, name)),
      )
    }
    if (capture) {
      capture = false
      const copy = document.createElement('canvas')
      copy.width = w
      copy.height = h
      copy.getContext('2d')!.drawImage(canvas, 0, 0)
      download(copy.toDataURL(), 'png')
    }
    if (!playback && ticks.length < 18000) {
      ticks.push(tick)
      intervals.push(elapsed)
      if (
        tick.action ||
        tick.pointer ||
        tick.look ||
        tick.zoom ||
        result.rebuild ||
        ticks.length % 30 === 1
      )
        events.push({
          frame: ticks.length,
          time: clock,
          eye: value.eye,
          target: value.target,
          fov: value.scene?.camera.fov ?? value.fov ?? 0.83,
          metrics: value.metrics,
          geometry: result.geometry,
          far: result.far,
          plan: result.plan,
          render: result.size,
        })
    }
    busy.hidden = true
    document.body.dataset.frames = String(++completed)
    document.body.dataset.demo = code(demo.id)
    const data = { ...value.metrics, ...(result.cameras ? { 복구: result.retries + '회' } : {}) }
    const k = JSON.stringify(data)
    if (metrics !== k) {
      metrics = k
      const dl = q('#metrics')
      dl.replaceChildren(
        ...Object.entries(data).map(([a, b]) => {
          const pair = document.createElement('div'),
            dt = document.createElement('dt'),
            dd = document.createElement('dd')
          dt.textContent = a
          dd.textContent = String(b)
          pair.append(dt, dd)
          return pair
        }),
      )
    }
    q('#note').textContent = value.note ?? ''

    if (
      completed % 8 === 1 ||
      redraw ||
      result.rebuild ||
      tick.action ||
      tick.look ||
      tick.pointer ||
      tick.zoom ||
      tick.keys.length ||
      paused ||
      (playback && cursor >= playback.length)
    ) {
      q('#info').textContent = JSON.stringify({
        time: clock.toFixed(3),
        eye: value.eye,
        target: value.target,
        fov: value.scene?.camera.fov ?? value.fov ?? 0.83,
        ...result,
      })
    }
    if (playback && cursor >= playback.length) {
      pause(true)
      playback = undefined
    }
    const submitted = performance.now()
    // A fence covers only work submitted up to this point. Waiting for the
    // oldest of three keeps at most two submissions queued at the next RAF.
    const done = device.language === 'wgsl' ? device.gpu.queue.onSubmittedWorkDone() : device.idle()
    pendingFrames.push(
      done.catch((error) => {
        if (!stopped && !signal.aborted) fail(error)
        stopped = true
      }),
    )
    let wait = 0
    if (pendingFrames.length >= 3) {
      await pendingFrames.shift()
      wait = performance.now() - submitted
    }
    if (profiler.active && !paused && !signal.aborted)
      profiler.record({ now, cpu: submitted - start, wait, report, cost, geometry: result.geometry })
  }

  let raf = 0,
    inFlight = Promise.resolve()
  const tick = (time: number) => {
    if (signal.aborted || stopped) return
    inFlight = play(time)
      .then(() => {
        if (!signal.aborted && !stopped) raf = requestAnimationFrame(tick)
      })
      .catch((error) => {
        if (!signal.aborted) fail(error)
      })
  }
  raf = requestAnimationFrame(tick)
  return async () => {
    stopped = true
    clearTimeout(resize)
    cancelAnimationFrame(raf)
    await inFlight
    try {
      await device.idle()
    } finally {
      stage.close()
      device.dispose()
    }
  }
}
