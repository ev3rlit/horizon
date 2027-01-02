import { retireCanvas } from '../radiance-band/canvas'
import { width, height } from './paint'
import { lens } from './district'
import { dream, type Effects } from './dream'
import { defaultLook, looks, type Look } from './film'
import { night } from './scene'

export async function openSeoul(root: HTMLElement, editor = false) {
  const opts = new URLSearchParams(location.search)
  const names = Object.keys(looks) as Look[]
  const initialLook = opts.get('look') ?? root.dataset.look
  let look = names.find((name) => name === initialLook) ?? defaultLook
  let effects: Effects = { ...dream }
  const off = { breath: false, haze: false, reflection: false }
  if (opts.get('effects') === 'off') effects = off
  const requested = opts.get('api')
  let api: 'webgpu' | 'webgl2' =
    requested === 'webgl2' || (!requested && !navigator.gpu) ? 'webgl2' : 'webgpu'
  const app = document.createElement('section')
  app.className = 'seoul-night'
  document.title = '서울의 밤 · Everlight' + (editor ? ' 에디터' : '')
  app.innerHTML = `<style>
.seoul-night{position:fixed;inset:0;background:#080e17;color:#fff;display:grid;place-items:center;font:14px system-ui;cursor:none}
.seoul-night canvas{display:block;width:100%;height:100%;position:absolute;inset:0;object-fit:contain}
.seoul-night output{z-index:1;max-width:90%;letter-spacing:.08em}
.seoul-night nav{display:flex;flex-wrap:wrap;justify-content:center;max-width:95%;align-items:center;position:absolute;bottom:5%;gap:6px;padding:5px;border:1px solid #eef3ff36;border-radius:28px;background:#0c1524d9;backdrop-filter:blur(14px);opacity:0;pointer-events:none;transition:opacity .4s}
.seoul-night button{font:500 13px system-ui;color:inherit;border:0;padding:10px 15px;background:transparent;border-radius:22px;cursor:pointer;white-space:nowrap}
.seoul-night button:hover,.seoul-night button:focus-visible{background:#d9edff26}
.seoul-night[data-ui],.seoul-night:focus-within{cursor:auto}
.seoul-night[data-ui] nav,.seoul-night nav:has(:focus-visible){opacity:1;pointer-events:auto}
</style>
<canvas width="1920" height="1080" aria-label="서울의 밤, 산 능선 아래 도심과 오른쪽 대로의 차량"></canvas>
<output>서울의 밤</output>
<nav aria-label="장면 조절"><button title="Space">일시 정지</button><button title="L">간판 끄기</button><button title="색감 전환 (C)" aria-label="색감 전환"></button><button title="전체 효과 D · 호흡 B · 대기 H · 반사 R"></button><button title="F">전체 화면</button></nav>`
  root.replaceChildren(app)
  let canvas = app.querySelector('canvas')!
  const status = app.querySelector('output')!
  const [play, light, color, effect, full] = app.querySelectorAll('button')
  const stop = new AbortController(),
    { signal } = stop
  let scene: Awaited<ReturnType<typeof night>> | undefined
  const initial = Number(opts.get('time'))
  let time = Number.isFinite(initial) ? Math.max(0, initial) : 0,
    paused = opts.get('paused') === '1',
    lit = true
  let previous = 0,
    frame = 0,
    timer = 0
  function close() {
    if (signal.aborted) return
    stop.abort()
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    try {
      scene?.dispose()
    } finally {
      retireCanvas(canvas, api)
      app.remove()
    }
  }
  function draw(dt: number) {
    scene!.draw(time, dt, lit, look, effects)
    const state = Object.values(effects).every(Boolean)
      ? '전체 효과'
      : Object.values(effects).some(Boolean)
        ? '일부 효과'
        : '효과 꺼짐'
    if (effect.textContent !== state) effect.textContent = state
    if (canvas.dataset.look !== look) {
      canvas.dataset.look = look
      color.textContent = looks[look].label
    }
    canvas.dataset.time = String(time)
    if (canvas.dataset.lit !== String(lit)) canvas.dataset.lit = String(lit)
    if (canvas.dataset.paused !== String(paused)) canvas.dataset.paused = String(paused)
    const label = paused ? '재생' : '일시 정지'
    if (play.textContent !== label) play.textContent = label
    const action = lit ? '간판 끄기' : '간판 켜기'
    if (light.textContent !== action) light.textContent = action
  }
  function schedule() {
    cancelAnimationFrame(frame)
    if (!paused && !document.hidden) frame = requestAnimationFrame(animate)
  }
  function animate(now: number) {
    const dt = previous ? Math.max(0, (now - previous) / 1000) : 0
    previous = now
    time += dt
    try {
      draw(dt)
      schedule()
    } catch (error) {
      failure(error)
    }
  }
  function failure(error: unknown) {
    close()
    const message = document.createElement('p')
    message.textContent = '서울의 밤을 열 수 없습니다. ' + String(error)
    root.replaceChildren(message)
    console.error(error)
  }
  function reveal() {
    clearTimeout(timer)
    app.dataset.ui = ''
    timer = window.setTimeout(() => delete app.dataset.ui, 2100)
  }
  try {
    try {
      scene = await night(canvas, api)
    } catch (error) {
      if (requested || api === 'webgl2') throw error
      console.warn('WebGPU unavailable', error)
      const replacement = canvas.cloneNode() as HTMLCanvasElement
      canvas.replaceWith(replacement)
      canvas = replacement
      api = 'webgl2'
      scene = await night(canvas, api)
    }
    draw(0)
    status.remove()
    canvas.dataset.api = api
    play.onclick = () => {
      paused = !paused
      previous = 0
      draw(0)
      schedule()
    }
    light.onclick = () => {
      lit = !lit
      draw(0)
    }
    color.onclick = () => {
      look = names[(names.indexOf(look) + 1) % names.length]
      draw(0)
    }
    effect.onclick = () => {
      effects = Object.values(effects).some(Boolean) ? off : dream
      draw(0)
    }
    const keys: Record<string, keyof Effects> = { KeyB: 'breath', KeyH: 'haze', KeyR: 'reflection' }
    full.onclick = () => {
      void (document.fullscreenElement ? document.exitFullscreen() : app.requestFullscreen()).catch(
        (error) => console.warn(error),
      )
    }
    full.hidden = !document.fullscreenEnabled
    document.addEventListener(
      'fullscreenchange',
      () => {
        full.textContent = document.fullscreenElement ? '축소' : '전체 화면'
      },
      { signal },
    )
    document.addEventListener(
      'visibilitychange',
      () => {
        previous = 0
        schedule()
      },
      { signal },
    )
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return
        if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault()
          play.click()
        }
        const key = keys[e.code]
        if (key) {
          effects = { ...effects, [key]: !effects[key] }
          draw(0)
        }
        if (e.code === 'KeyD') effect.click()
        if (e.code === 'KeyC') color.click()
        if (e.code === 'KeyL') light.click()
        if (e.code === 'KeyF' && !full.hidden) full.click()
      },
      { signal },
    )
    if (editor) {
      light.title = 'B7 · sign.ts · 450–490 nm (L)'
      canvas.addEventListener(
        'click',
        (e) => {
          const box = canvas.getBoundingClientRect()
          const scale = Math.min(box.width / canvas.width, box.height / canvas.height)
          const x =
            ((e.clientX - box.left - box.width / 2) / (scale * canvas.width) + 0.5) * width - lens.pad
          const y = ((e.clientY - box.top - box.height / 2) / (scale * canvas.height) + 0.5) * height
          if (x > 1094 && x < 1212 && y > 378 && y < 640) {
            light.click()
            reveal()
          }
        },
        { signal },
      )
    }
    app.addEventListener('pointermove', reveal, { signal })
    app.addEventListener('pointerdown', reveal, { signal })
    schedule()
  } catch (error) {
    failure(error)
    throw error
  }
  return close
}
