import { timeline } from '../demos/profile'
import { mount, type Options } from './level'
import { cameras, controls, icon, type Action } from './controls'
import { flight, guided, groundView, overlook, duration, frameTime, vista, type Pose } from './route'
import { planting, type Planting } from './forest'
import { inspectPlot, pick, type Plot } from './probe'
import { seed } from './basin'
import { fieldDesk } from './field-panel'
import { type Site } from './flood'

type Level = Awaited<ReturnType<typeof mount>>
type Frame = Awaited<ReturnType<Level['draw']>>
const number = new Intl.NumberFormat('ko-KR')
const fixed = (n: number | null) => (n === null ? '미측정' : n.toFixed(2) + ' ms')
const metric = (name: string, value: string) =>
  `<div class="metric"><span>${name}</span><b>${value}</b></div>`
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const movement = [
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyE',
  'KeyQ',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
]
export function readOptions(query: URLSearchParams): Options {
  const value = Number(query.get('seed'))
  return {
    grass: query.has('grass') ? query.get('grass') !== '0' : planting.grass,
    farGrass: query.has('farGrass') ? query.get('farGrass') !== '0' : planting.farGrass,
    detail: query.has('detail') ? query.get('detail') !== '0' : planting.detail,
    surface: query.has('surface') ? query.get('surface') !== '0' : planting.surface,
    transfer: query.get('transfer') === 'full' ? 'full' : 'pages',
    record: query.get('inspect') === '1',
    h: query.get('h') === '2160' ? 2160 : 1080,
    api:
      query.get('api') === 'webgl2' || (!query.has('api') && !('gpu' in navigator))
        ? 'webgl2'
        : 'webgpu',
    seed: Number.isSafeInteger(value) && value > 0 && value <= 0x7fffffff ? value : seed,
  }
}
export async function openCopperbend(host: HTMLElement) {
  const query = new URLSearchParams(location.search)
  const options = readOptions(query)
  const ui = controls(host)
  const { canvas } = ui
  const controller = new AbortController()
  let level: Level
  try {
    level = await mount(canvas, options)
  } catch (error) {
    if (query.has('api') || options.api === 'webgl2') throw error
    console.warn('WebGPU 초기화에 실패해 WebGL 2로 엽니다.', error)
    const other = canvas.cloneNode() as HTMLCanvasElement
    canvas.replaceWith(other)
    options.api = 'webgl2'
    level = await mount(other, options)
    return run({ ...ui, canvas: other }, level, options, query, controller)
  }
  return run(ui, level, options, query, controller)
}
function run(
  ui: ReturnType<typeof controls>,
  level: Level,
  options: Options,
  query: URLSearchParams,
  controller: AbortController,
) {
  const { q, button, root, canvas, panel, bar } = ui
  const { signal } = controller,
    { land } = level
  const meter = timeline()
  const manual = query.get('inspect') === '1'
  const review = query.get('profile') === '1'
  const slider = q<HTMLInputElement>('#cover')
  const grassCheck = q<HTMLInputElement>('[data-grass]')
  const farCheck = q<HTMLInputElement>('[data-far-grass]')
  const branchCheck = q<HTMLInputElement>('[data-detail]')
  const surfaceCheck = q<HTMLInputElement>('[data-surface]')
  const marker = q('.pin')
  const keys = new Set<string>()
  let hidden = manual || query.get('hud') === '0'
  let track = 0,
    playing = false,
    suspended = false,
    density = planting.density,
    grass = options.grass ?? planting.grass,
    farGrass = options.farGrass ?? planting.farGrass,
    detail = options.detail ?? planting.detail,
    surface = options.surface ?? planting.surface
  let selected: Plot | undefined
  const undo: Planting[] = [],
    redo: Planting[] = []
  const state = (): Planting => ({ density, grass, farGrass, detail, surface })
  const entry = Math.floor(Number(query.get('view') ?? root.parentElement?.dataset.view) || 1)
  let view = clamp(entry, 1, cameras.length)
  let path = view
  let pose = vista(land, view),
    time = 0
  let dirty = true,
    cut = true,
    closed = false,
    raf = 0,
    wake = 0,
    prev = 0,
    profileAt = 0
  let drag:
    { id: number; left: number; top: number; yaw: number; pitch: number; moved: boolean } | undefined
  const fields = fieldDesk(root, land, resetMeasurement, (at?: Site) => {
    pose = at
      ? {
          x: at.x + 34,
          y: Math.max(land.height(at.x + 34, at.s - 69) + 18, land.height(at.x, at.s) + 82),
          s: at.s - 69,
          yaw: -0.14,
          pitch: -0.835,
          fov: 0.91,
        }
      : { x: -95, y: 238, s: 136, yaw: 0.481, pitch: -0.58, fov: 0.94 }
    time = track = 0
    playing = false
    suspended = true
    view = at ? 9 : 10
    path = 1
    status()
  })
  const dispose = () => {
    if (closed) return
    closed = true
    cancelAnimationFrame(raf)
    clearTimeout(wake)
    controller.abort()
    level.dispose()
    root.remove()
  }
  function fail(cause: unknown) {
    canvas.dataset.error = String(cause)
    console.error(cause)
    const error = q('.loading')
    error.textContent = String(cause).slice(0, 280)
    error.hidden = false
    controller.abort()
    cancelAnimationFrame(raf)
    clearTimeout(wake)
  }
  function show() {
    clearTimeout(wake)
    root.classList.remove('idle')
    bar.hidden = hidden
    if (!hidden)
      wake = window.setTimeout(() => {
        if (panel.help.hidden && panel.inspect.hidden && panel.basin.hidden) root.classList.add('idle')
      }, 3300)
  }
  function status() {
    button('play').innerHTML = icon(playing ? 'pause' : 'play')
    button('play').title = playing
      ? '일시 정지 · Space'
      : path === overlook
        ? '강변 초원 하강 · Space'
        : groundView(path)
          ? '숲길 산책 · Space'
          : '능선 비행 · Space'
    button('play').setAttribute('aria-label', button('play').title)
    cameras.forEach((name, i) => button(name).setAttribute('aria-pressed', String(i + 1 === view)))
    for (const key of ['inspect', 'meter', 'help', 'basin'] as const)
      button(key).setAttribute('aria-pressed', String(!panel[key].hidden))
    q('.progress').style.width = (100 * track) / duration + '%'
    root.dataset.playing = String(playing)
    root.dataset.view = String(view)
    root.dataset.path = String(path)
  }
  function stats(now: number, shot: Frame) {
    if (panel.meter.hidden || now - profileAt < 220) return
    profileAt = now
    const { summary, samples } = meter.read()
    const rows = shot.counts
    const { metrics, renderSize } = shot.report
    const gpu = options.api === 'webgpu' ? 'WebGPU' : 'WebGL 2'
    q('.stats small').textContent = gpu + '  ·  ' + renderSize.join(' × ') + '  ·  시드 ' + land.key
    const tree = (n: number) => number.format(n)
    q('.traces').innerHTML = [
      metric('요청 간격 p95', summary ? fixed(summary.p95) : '수집 중'),
      metric('평균 요청 빈도', summary ? summary.fps.toFixed(1) + ' Hz' : '—'),
      metric('CPU 제출', fixed(summary?.cpu ?? shot.cpu)),
      metric('GPU 실행', fixed(summary?.gpu ?? null)),
      metric('GPU 유효 표본', (summary?.gpuSamples ?? 0) + ' / ' + samples.length),
      metric('별도 대기', '미계측'),
      '<hr>',
      metric('현재 수목', tree(shot.total)),
      metric('이번 제출', tree(shot.trees)),
      metric('입체 가지', tree(rows.boughs)),
      metric('그중 잔가지 / 어린잎', tree(rows.twigs) + ' / ' + tree(rows.buds)),
      metric('풀잎 / 들꽃 구역', tree(rows.blades) + ' / ' + tree(rows.flowers)),
      metric('포기 / 군락 구역', tree(rows.tufts) + ' / ' + tree(rows.drifts)),
      metric('원경 풀 구역 / 지표 무늬', tree(rows.plumes) + ' / ' + (grass && farGrass ? '켬' : '끔')),
      metric('점 기반 수관', tree(rows.crowns)),
      metric('피복·색 통계', tree(rows.moments)),
      metric('그림자용 별도 제출', tree(rows.casters)),
      metric('업로드', tree(metrics['render.streaming.upload.bytes']) + ' B'),
      '<hr>',
      ...(summary?.top ?? []).map((p) => metric(summary!.passSource + ' · ' + p.name, fixed(p.ms))),
      '<small>가려진 수관도 제출 수에 포함됩니다.</small>',
    ].join('')
  }
  function reportPlot() {
    if (panel.inspect.hidden) return
    const survey = selected && inspectPlot(selected, density)
    q('.region').textContent = survey
      ? `${survey.width} m × ${survey.width} m  ·  (${survey.x}, ${survey.s})`
      : '숲을 클릭해 구역을 선택하세요.'
    q('.readings').innerHTML = [
      metric('구역 안 나무', survey ? survey.trees + ' 그루' : '—'),
      metric('수직 투과율 추정', survey ? (survey.transmission * 100).toFixed(1) + '%' : '—'),
      metric('지형 시드', String(land.key)),
    ].join('')
    q<HTMLOutputElement>('output').value = Math.round(density * 100) + '%'
    q('.live-value code').textContent = 'planting.density = ' + density
    q('.layer-values code').textContent =
      'grass = ' +
      grass +
      ' · farGrass = ' +
      farGrass +
      ' · detail = ' +
      detail +
      ' · surface = ' +
      surface
    slider.value = String(Math.round(density * 100))
    grassCheck.checked = grass
    farCheck.checked = farGrass
    farCheck.disabled = !grass
    branchCheck.checked = detail
    surfaceCheck.checked = surface
    q<HTMLButtonElement>('[data-undo]').disabled = undo.length === 0
    q<HTMLButtonElement>('[data-redo]').disabled = redo.length === 0
    root.dataset.density = String(density)
  }
  function resetMeasurement() {
    dirty = true
    cut = true
    prev = 0
    meter.reset()
  }
  function apply(value: Planting) {
    density = value.density
    grass = value.grass
    farGrass = value.farGrass
    detail = value.detail
    surface = value.surface
    playing = false
    suspended = true
    reportPlot()
    status()
    resetMeasurement()
  }
  function edit(value: Partial<Planting>, continuing = false) {
    const next = { ...state(), ...value }
    if (!Number.isFinite(next.density)) return
    next.density = clamp(next.density, 0, 1)
    if (
      next.density === density &&
      next.grass === grass &&
      next.farGrass === farGrass &&
      next.detail === detail &&
      next.surface === surface
    )
      return
    if (!continuing) {
      undo.push(state())
      if (undo.length > 64) undo.shift()
    }
    redo.length = 0
    apply(next)
  }
  function recall(from: Planting[], to: Planting[]) {
    const entry = from.pop()
    if (!entry) return
    to.push(state())
    apply(entry)
  }
  function inspect(u = 0.435, v = 0.685) {
    fields.close()
    playing = false
    suspended = true
    selected = pick(land, pose, u, v, density)
    marker.style.left = u * 100 + '%'
    marker.style.top = v * 100 + '%'
    marker.hidden = !selected
    panel.inspect.hidden = false
    panel.help.hidden = true
    if (innerWidth < 665) panel.meter.hidden = true
    reportPlot()
    status()
    dirty = true
  }
  function closeInspector() {
    if (panel.inspect.hidden) return
    panel.inspect.hidden = true
    marker.hidden = true
    selected = undefined
    suspended = false
    prev = 0
  }
  function setView(n: number) {
    fields.close()
    closeInspector()
    if (n === 9 || n === 10) {
      panel.help.hidden = panel.meter.hidden = true
      fields.open(n === 10)
      status()
      return
    }
    view = n
    path = n
    playing = false
    suspended = false
    track = 0
    time = 0
    pose = vista(land, n)
    resetMeasurement()
    status()
  }
  function free() {
    if (!panel.inspect.hidden) closeInspector()
    if (playing || view !== 0 || track !== 0 || suspended) {
      playing = false
      track = 0
      view = 0
      path = 1
      suspended = !panel.basin.hidden
      status()
    }
    dirty = true
  }
  function act(name: Action) {
    show()
    const id = cameras.indexOf(name)
    if (id >= 0) return setView(id + 1)
    if (name === 'play') {
      if (playing) {
        playing = false
        suspended = true
      } else {
        closeInspector()
        fields.close()
        if (track === duration || !track) {
          track = 0
          pose = guided(land, path, 0)
          resetMeasurement()
        }
        suspended = false
        playing = true
        view = 0
      }
      prev = 0
      dirty = true
    }
    if (name === 'restart') {
      undo.length = redo.length = 0
      land.fields.reset()
      apply(planting)
      setView(view || (groundView(path) || path === overlook ? path : 1))
    }
    if (name === 'basin') {
      if (panel.basin.hidden) return setView(9)
      fields.close()
      resetMeasurement()
    }
    if (name === 'inspect') {
      if (panel.inspect.hidden) inspect()
      else closeInspector()
    }
    if (name === 'help') {
      if (!panel.basin.hidden) {
        fields.close()
        resetMeasurement()
      }
      if (!panel.inspect.hidden) closeInspector()
      panel.help.hidden = !panel.help.hidden
      if (innerWidth < 665) panel.meter.hidden = true
    }
    if (name === 'meter') {
      panel.meter.hidden = !panel.meter.hidden
      if (innerWidth < 665) {
        panel.help.hidden = true
        fields.close()
        closeInspector()
      }
      dirty = true
      profileAt = -Infinity
    }
    if (name === 'full') {
      const op = document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()
      op.catch(() => (button('full').hidden = true))
    }
    status()
  }
  function move(dt: number) {
    const down = (code: string) => Number(keys.has(code))
    if (!movement.some((k) => keys.has(k))) return
    free()
    pose.yaw += (down('ArrowRight') - down('ArrowLeft')) * dt
    pose.pitch = clamp(pose.pitch + (down('ArrowUp') - down('ArrowDown')) * dt, -1.43, 1.43)
    const a = down('KeyW') - down('KeyS'),
      b = down('KeyD') - down('KeyA')
    const h = down('KeyE') - down('KeyQ')
    const height = pose.y - land.fields.floor(pose.x, pose.s)
    const speed =
      ((down('ShiftLeft') || down('ShiftRight') ? 147 : height < 4 ? 3.1 : 32) * dt) /
      Math.max(1, Math.hypot(a, b, h))
    pose.x = clamp(pose.x + speed * (a * Math.sin(pose.yaw) + b * Math.cos(pose.yaw)), -2700, 2700)
    pose.s = clamp(pose.s + speed * (a * Math.cos(pose.yaw) - b * Math.sin(pose.yaw)), -1360, 4520)
    const floor = land.fields.floor(pose.x, pose.s)
    pose.y = clamp((height < 4 && !h ? floor + height : pose.y) + h * speed, floor + 1.25, 1760)
  }
  window.addEventListener(
    'keydown',
    (event) => {
      if (
        event.code === 'Space' &&
        event.target instanceof HTMLElement &&
        event.target.closest('button,summary,input[type="checkbox"]')
      )
        return
      if (event.target instanceof HTMLInputElement && event.code.startsWith('Arrow')) return
      if (
        (event.ctrlKey || event.metaKey) &&
        !panel.inspect.hidden &&
        (event.code === 'KeyZ' || event.code === 'KeyY')
      ) {
        event.preventDefault()
        if (event.shiftKey || event.code === 'KeyY') recall(redo, undo)
        else recall(undo, redo)
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (event.code === 'ShiftLeft' || event.code === 'ShiftRight' || movement.includes(event.code)) {
        keys.add(event.code)
        event.preventDefault()
        return
      }
      if (event.repeat) return
      const key: Record<string, Action> = {
        Space: 'play',
        KeyI: 'inspect',
        KeyR: 'restart',
        KeyG: 'meter',
        KeyF: 'full',
        Slash: 'help',
      }
      if (key[event.code]) act(key[event.code])
      else if (/^(Digit|Numpad)[0-9]$/.test(event.code)) setView(Number(event.code.at(-1)) || 10)
      else if (event.code === 'KeyV') {
        if (grass) edit({ farGrass: !farGrass })
      } else if (event.code === 'KeyH') {
        hidden = !hidden
        show()
      } else if (event.code === 'Escape') {
        panel.help.hidden = panel.meter.hidden = true
        if (!panel.basin.hidden) {
          fields.close()
          resetMeasurement()
        }
        closeInspector()
        status()
      } else return
      event.preventDefault()
    },
    { signal },
  )
  window.addEventListener('keyup', (e) => keys.delete(e.code), { signal })
  window.addEventListener(
    'blur',
    () => {
      keys.clear()
      drag = undefined
      prev = 0
    },
    { signal },
  )
  root.addEventListener('pointermove', show, { signal })
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0) return
      canvas.focus({ preventScroll: true })
      canvas.setPointerCapture(e.pointerId)
      drag = {
        id: e.pointerId,
        left: e.clientX,
        top: e.clientY,
        yaw: pose.yaw,
        pitch: pose.pitch,
        moved: false,
      }
    },
    { signal },
  )
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (!drag || drag.id !== e.pointerId) return
      const x = e.clientX - drag.left,
        y = e.clientY - drag.top
      if (!drag.moved && Math.hypot(x, y) < 4) return
      drag.moved = true
      free()
      const scale = 1.45 / canvas.clientHeight
      pose.yaw = drag.yaw + x * scale
      pose.pitch = clamp(drag.pitch - y * scale, -1.43, 1.43)
    },
    { signal },
  )
  canvas.addEventListener(
    'pointerup',
    (e) => {
      if (!drag || drag.id !== e.pointerId) return
      if (!drag.moved) {
        const rect = canvas.getBoundingClientRect()
        const u = (e.clientX - rect.left) / rect.width,
          v = (e.clientY - rect.top) / rect.height
        if (!panel.basin.hidden) fields.select(pose, u, v)
        else inspect(u, v)
      }
      drag = undefined
    },
    { signal },
  )
  canvas.addEventListener(
    'pointercancel',
    () => {
      drag = undefined
    },
    { signal },
  )
  bar.onclick = (e) => {
    const clicked = (e.target as Element).closest<HTMLButtonElement>('button')
    if (clicked) {
      clicked.blur()
      act(clicked.dataset.action as Action)
    }
  }
  for (const key of ['inspect', 'help', 'meter', 'basin'] as const) {
    panel[key].querySelector<HTMLButtonElement>('[data-close]')!.onclick = () => act(key)
  }
  let sliding = false
  slider.oninput = () => {
    edit({ density: slider.valueAsNumber / 100 }, sliding)
    sliding = true
  }
  slider.onchange = () => {
    sliding = false
  }
  grassCheck.onchange = () => edit({ grass: grassCheck.checked })
  farCheck.onchange = () => edit({ farGrass: farCheck.checked })
  branchCheck.onchange = () => edit({ detail: branchCheck.checked })
  surfaceCheck.onchange = () => edit({ surface: surfaceCheck.checked })
  q('[data-thin]').onclick = () => edit({ density: 0.25 })
  q('[data-undo]').onclick = () => recall(undo, redo)
  q('[data-redo]').onclick = () => recall(redo, undo)
  if (!document.fullscreenEnabled) button('full').hidden = true

  function present(shot: Frame, now: number, dt: number) {
    const { cpu, cost, report, trees, total } = shot
    meter.record({ now, cpu, cost, report, wait: 0 })
    stats(now, shot)
    Object.assign(canvas.dataset, {
      ready: 1,
      frame: report.frame,
      api: options.api,
      trees,
      total,
      day: land.fields.day,
      years: land.fields.stand.plan.years,
      broadleaf: land.fields.stand.broadleaf,
      stage: land.fields.weather.stage,
      channel: land.fields.weather.open,
      lens: fields.mode,
      revision: land.fields.revision,
      density,
      grass,
      farGrass,
      detail,
      surface,
      plumes: shot.counts.plumes,
      twigs: shot.counts.twigs,
      buds: shot.counts.buds,
      herbs:
        shot.counts.blades +
        shot.counts.flowers +
        shot.counts.tufts +
        shot.counts.drifts +
        shot.counts.plumes,
      path,
      time,
      view,
      dt,
      size: report.renderSize.join('x'),
    })
    q('.loading').hidden = true
  }
  async function step(stamp: number) {
    if (closed || signal.aborted) return
    const { now, dt } = frameTime(prev, stamp)
    prev = now
    move(dt)
    fields.step()
    if (playing) {
      track = clamp(track + dt, 0, duration)
      pose = guided(land, path, track)
      time = track
      q('.progress').style.width = (100 * track) / duration + '%'
      if (track >= duration) {
        playing = false
        status()
      }
      dirty = true
    } else if (!suspended) {
      time += dt
      dirty = true
    }
    if (dirty) {
      const discontinuity = cut
      cut = dirty = false
      const floor = land.fields.floor(pose.x, pose.s)
      if (pose.y < floor + 1.1) pose = { ...pose, y: floor + 1.1 }
      fields.place(pose)
      const result = await level.draw(pose, time, density, dt, discontinuity, state(), fields.mode)
      if (closed) return
      present(result, now, dt)
    }
    raf = requestAnimationFrame(tick)
  }
  const tick = (now: number) => void step(now).catch(fail)
  async function draw(
    id: number,
    p: Pose = id >= 100 ? flight((id - 100) / 10) : vista(land, id),
    t = id >= 100 ? (id - 100) / 10 : 0,
    value = planting.density,
  ) {
    const shot = await level.draw(p, t, value, 0, true, state())
    pose = p
    time = t
    density = value
    present(shot, performance.now(), 0)
    const { report, trees, total, counts, terrain, cpu } = shot
    return { pose: p, trees, total, counts, terrain, cpu, frame: report.frame, metrics: report.metrics }
  }
  async function init() {
    if (manual) {
      const state = await draw(view)
      Object.assign(window, {
        copperbend: {
          draw,
          state,
          level,
          flight,
          vista,
          guided: (id: number, t: number) => guided(land, id, t),
        },
      })
    } else {
      status()
      if (entry === 9 || entry === 10) setView(entry)
      if (review) act('meter')
      if (entry !== 9 && entry !== 10 && (query.get('play') ?? root.parentElement?.dataset.play) === '1')
        act('play')
      show()
      await step(performance.now())
    }
  }
  return init().then(
    () => dispose,
    (error) => {
      dispose()
      throw error
    },
  )
}
