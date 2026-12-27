import { loadScans, hasScans } from './scanned'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { catalogue, code, demos, passage } from './gallery'
import { player } from './player'
import type { Input } from './spec'

const q = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!
const query = new URLSearchParams(location.search)
const n = Number(query.get('d')?.replace(/^D/i, '') || 8)
const item = catalogue.find((d) => d.id === n) ?? catalogue[5]
const api = q<HTMLSelectElement>('#api'),
  size = q<HTMLSelectElement>('#size'),
  pass = q<HTMLSelectElement>('#pass')
api.value =
  query.get('api') === 'webgl2' || (!query.has('api') && !('gpu' in navigator)) ? 'webgl2' : 'webgpu'
size.value = ['360', '540', '720', '1080'].includes(query.get('h') ?? '') ? query.get('h') + 'p' : '720p'
const h = parseInt(size.value),
  w = (h * 16) / 9
const sunset = item.id === 8 && (!query.has('d') || query.get('shot') === 'sunset')
const link = (id: number) =>
  '?d=' +
  code(id) +
  '&api=' +
  api.value +
  '&h=' +
  parseInt(size.value) +
  (id === 8 && sunset ? '&shot=sunset' : '')
const series = [
  { title: '풍경과 빛', ids: [8, 6, 1, 5, 13, 19, 20] },
  { title: '렌더링 비교', ids: [4, 7, 2, 9, 10, 16] },
  { title: '엔진 기능 시험', ids: [3, 11, 12, 14, 15, 17, 18] },
]
const section = series.find((s) => s.ids.includes(item.id))!
const group = document.createElement('h3')
group.textContent = section.title
q('nav').append(group)
const stepLink = (by: number) =>
  link(section.ids[(section.ids.indexOf(item.id) + by + section.ids.length) % section.ids.length])
for (const number of section.ids) {
  const entry = catalogue.find((d) => d.id === number)!
  const a = document.createElement('a')
  a.href = link(entry.id)
  const id = document.createElement('span')
  id.textContent = code(entry.id)
  a.append(id, entry.title)
  if (entry === item) {
    a.setAttribute('aria-current', 'page')
    q('#section').textContent = id.textContent + '  /  ' + section.title
  }
  q('nav').append(a)
}
const links = document.createElement('div')
links.className = 'sections'
for (const target of series.filter((s) => s !== section)) {
  const anchor = document.createElement('a')
  anchor.href = link(target.ids[0])
  anchor.textContent = target.title + '  ↗'
  links.append(anchor)
}
q('nav').append(links)
const detail = q<HTMLButtonElement>('#detail')
detail.hidden = !hasScans(item.id)
detail.textContent = query.get('detail') === 'off' ? '스캔 재질 켜기' : '스캔 재질 끄기'
detail.onclick = () =>
  location.assign(link(item.id) + (query.get('detail') === 'off' ? '' : '&detail=off'))
q('h1').textContent = item.title
document.title = code(item.id) + ' · ' + item.title + ' — Everlight'
q('#goal').textContent = item.subtitle
q('#hint').textContent = item.hint ?? ''
q('#list').onclick = () => document.body.classList.toggle('menu')
q('main').onclick = () => document.body.classList.remove('menu')
q('#prev').onclick = () => location.assign(stepLink(-1))
q('#next').onclick = () => location.assign(stepLink(1))
api.onchange = size.onchange = () => location.assign(link(item.id))
q('#full').onclick = () =>
  document.fullscreenElement ? document.exitFullscreen() : q('#stage').requestFullscreen()
q('[aria-current]').scrollIntoView({ block: 'nearest' })
if (document.body.scrollHeight > innerHeight) window.scrollTo(0, 0)
const busy = q('#busy')
const keys = new Set<string>()
type Tick = { dt: number; keys: string[]; action?: string; pointer?: Input['pointer'] }
const pending: Pick<Tick, 'action' | 'pointer'>[] = []
let paused = false,
  playback: Tick[] | undefined,
  ticks: Tick[] = [],
  cursor = 0
const pause = (next: boolean) => {
  paused = next
  q('#pause').textContent = paused ? '계속하기' : '일시정지'
}
q('#pause').onclick = () => {
  pause(!paused)
  q('#pause').blur()
}
q('#reset').onclick = () => location.reload()
function runAction(index: number) {
  if (item === passage) {
    const sub = q<HTMLIFrameElement>('iframe')
    sub.src =
      '../../passage/index.html?width=' + w + '&api=' + api.value + ['&play=1', '', '&time=41.5'][index]
    sub.focus()
    return
  }
  if (!playback && item.actions[index]) pending.push({ action: item.actions[index] })
}
item.actions.forEach((s, i) => {
  const b = document.createElement('button')
  const k = document.createElement('kbd')
  k.textContent = String(i + 1)
  b.append(k, s)
  b.onclick = () => {
    runAction(i)
    b.blur()
  }
  q('#controls').append(b)
})
function download(data: string, ext: string) {
  const a = document.createElement('a')
  a.download = code(item.id) + '-' + api.value + '-' + ticks.length + '.' + ext
  a.href = data
  a.click()
}
function fail(e: unknown) {
  busy.hidden = false
  busy.classList.add('error')
  busy.textContent =
    (e instanceof Error ? e.message : String(e)) + ' · 상단에서 다른 그래픽 API를 선택해 보세요.'
  document.body.dataset.error = String(e)
  console.error(e)
}
async function launch() {
  if (item.id === 13) {
    const frame = document.createElement('iframe')
    frame.title = passage.title
    frame.allow = 'fullscreen; autoplay'
    q('#screen').replaceChildren(frame)
    for (const sel of ['#pause', '#pass', '#metrics', 'details']) q(sel).hidden = true
    busy.hidden = true
    runAction(0)
    return
  }
  const demo = demos.find((d) => d.id === item.id)!
  if (sunset) pending.push({ action: demo.actions[8] })
  const enabled = query.get('detail') !== 'off'
  if (hasScans(item.id)) busy.textContent = '표면 재질 불러오는 중'
  const [shade, landscape] = await Promise.all([
    loadScans(item.id, enabled),
    item.id === 1 && enabled ? import('./outcrop').then((m) => m.outcrop()) : Promise.resolve(undefined),
  ])
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.setAttribute('aria-label', demo.title)
  q('#screen').replaceChildren(canvas)
  const device = await (api.value === 'webgpu'
    ? createWebGPUDevice({ canvas })
    : createWebGL2Device({ canvas }))
  const createPlayer = () =>
    player(device, [w, h], (state) => {
      if (!busy.hidden) busy.textContent = '셰이더 준비 중   ' + state.done + ' / ' + state.total
    })
  let stage = createPlayer(),
    step = demo.create(),
    clock = 0,
    last = 0,
    completed = 0,
    capture = false,
    display: string | undefined,
    restart = false
  let frames: number[] = []
  let metrics = ''
  const intervals: number[] = []
  const events: unknown[] = []
  pass.onchange = () => {
    display = pass.value
    pass.blur()
  }
  canvas.onclick = (e) => {
    const r = canvas.getBoundingClientRect()
    if (!playback)
      pending.push({ pointer: { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height } })
  }
  onkeydown = (e) => {
    if (e.metaKey || e.altKey || e.ctrlKey || e.target instanceof HTMLSelectElement) return
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault()
    keys.add(e.code)
    if (e.repeat) return
    if (e.code === 'KeyP' || e.code === 'Space') pause(!paused)
    if (e.code === 'KeyR') location.reload()
    if (e.code.startsWith('Digit')) runAction(Number(e.code.slice(5)) - 1)
  }
  onkeyup = (e) => keys.delete(e.code)
  onblur = () => {
    keys.clear()
    last = 0
  }
  q('#snap').onclick = () => (capture = true)
  q('#replay').onclick = () => {
    if (ticks.length && !playback) restart = true
  }
  q('#save').onclick = () => {
    const json = {
      version: 1,
      id: code(item.id),
      api: api.value,
      platform: navigator.userAgent,
      size: [w, h],
      ticks,
      intervals,
      events,
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(json)], { type: 'application/json' }))
    download(url, 'json')
    setTimeout(() => URL.revokeObjectURL(url), 1500)
  }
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
      if (edge(0)) runAction(focus)
      if (direction || edge(0) || !buttons[focus].classList.contains('gamepad'))
        buttons.forEach((b, i) => b.classList.toggle('gamepad', i === focus))
    } else buttons[focus]?.classList.remove('gamepad')
    previous = pressed
  }
  // Signal each submission separately. Holding two outstanding frames lets the next
  // request start as soon as the oldest completes, even while the GPU is still busy.
  const pendingFrames: Promise<void>[] = []
  let stopped = false
  const play = async (now: number) => {
    gamepad()
    if (restart) {
      restart = false
      pause(false)
      pending.length = 0
      stage.close()
      stage = createPlayer()
      step = demo.create()
      keys.clear()
      clock = last = cursor = 0
      playback = ticks.slice()
      display = ''
      frames = []
    }
    if (paused && !pending.length && display === undefined && !capture) {
      last = 0
      return
    }
    const elapsed = last ? now - last : 0
    last = now
    const tick = playback?.[cursor++] ?? {
      dt: paused ? 0 : Math.min(0.1, elapsed / 1000),
      keys: [...keys],
      ...pending.shift(),
    }
    clock += tick.dt
    const initial = shade(step({ ...tick, time: clock, keys: new Set(tick.keys) }))
    const value = landscape ? landscape(initial) : initial
    if (display !== undefined) {
      await stage.show(display)
      display = undefined
    }
    const result = await stage.frame(value, clock, tick.dt)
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
      if (tick.action || tick.pointer || result.rebuild || ticks.length % 30 === 1)
        events.push({
          frame: ticks.length,
          time: clock,
          eye: value.eye,
          target: value.target,
          metrics: value.metrics,
          plan: result.plan,
          render: result.size,
        })
    }
    busy.hidden = true
    document.body.dataset.frames = String(++completed)
    document.body.dataset.demo = code(item.id)
    if (elapsed > 0) frames.push(elapsed)
    if (frames.length > 50) frames.shift()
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
    if (demo.id === 19 || demo.id === 20) {
      q('#route').textContent = [value.note, Object.values(value.metrics).slice(0, 2).join('  ·  ')]
        .filter(Boolean)
        .join('    /    ')
    }
    if (
      completed % 8 === 1 ||
      result.rebuild ||
      tick.action ||
      (playback && cursor >= playback.length)
    ) {
      const fps = frames.length
        ? Math.round((1000 * frames.length) / frames.reduce((a, b) => a + b, 0)) + ' fps'
        : ''
      q('#perf').textContent = result.size.join(' × ') + '  ·  ' + result.passes + ' passes  ' + fps
      q('#info').textContent = JSON.stringify(
        { time: clock.toFixed(3), eye: value.eye, ...result },
        null,
        2,
      )
      q('#recorded').textContent =
        (playback ? '재생 ' + cursor + ' / ' : '') +
        ticks.length +
        ' 프레임' +
        (ticks.length === 18000 ? ' · 기록 한도' : '')
    }
    if (playback && cursor >= playback.length) {
      pause(true)
      playback = undefined
    }
    // WebGPU's per-frame onSubmittedWorkDone regressed the sunset view.
    // Keep its batched wait. WebGL fences are cheaper and smooth the long stalls.
    if (api.value === 'webgpu') {
      if (completed % 3 === 0) await device.idle()
      return
    }
    pendingFrames.push(
      device.idle().catch((error) => {
        if (!stopped) fail(error)
        stopped = true
      }),
    )
    if (pendingFrames.length >= 3) await pendingFrames.shift()
  }
  const tick = (time: number) =>
    void play(time)
      .then(() => {
        if (!stopped) requestAnimationFrame(tick)
      })
      .catch(fail)
  requestAnimationFrame(tick)
}
launch().catch(fail)
