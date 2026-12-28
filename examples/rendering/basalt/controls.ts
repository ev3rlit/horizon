import type { mountBasalt } from './level'
import { views } from './island'
import { series, thumbnail, neighbor, demoId } from '../demos/navigation'

const icons = {
  gallery: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  pause: 'M8 5v14M16 5v14',
  play: 'M6 4l13 8-13 8z',
  wind: 'M3 8h11c4 0 4-6 0-6-1.8 0-2.7 1.1-2.7 2.5M2 12h17c4.4 0 4.4-6 1-6M4 16h10c4 0 4 6 0 6-1.6 0-2.6-.9-2.6-2.2',
  view: 'M2 7h5l2-3h6l2 3h5v13H2z M8 13a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  reset: 'M3 11a9 9 0 1 1 2 7M3 4v7h7',
  help: 'M9 9a3 3 0 1 1 4 3q-1 .45-1 2M12 17v.15M2 12a10 10 0 1 1 20 0 10 10 0 1 1-20 0',
  profile: 'M2 12h5l3-8 4 16 3-8h5',
  settings:
    'M3 7h2m5 0h11M3 17h11m5 0h2M5 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0m9 10a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0',
  full: 'M4 9V4h5M15 4h5v5M4 15v5h5M20 15v5h-5',
}
const svg = (id: keyof typeof icons) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  icons[id] +
  '"/></svg>'
const number = new Intl.NumberFormat('en-US')

export function controls(
  root: HTMLElement,
  level: Awaited<ReturnType<typeof mountBasalt>>,
  query: URLSearchParams,
  signal: AbortSignal,
) {
  const editor = query.has('sample')
  const hud = document.createElement('aside')
  hud.className = 'basalt-hud'
  root.append(hud)
  hud.innerHTML = `
  <nav class="group top" aria-label="보기 옵션"></nav>
  <nav class="group bottom" aria-label="재생과 시점"></nav>
  <section class="menu shots" hidden></section>
  <section class="menu shortcuts" hidden>
   <span>이동 · 빠르게</span><kbd>W A S D · Shift</kbd>
   <span>둘러보기</span><kbd>드래그 · 방향키</kbd>
   <span>높이</span><kbd>Q E · 휠</kbd>
   <span>시점 · 초기화</span><kbd>1 – 4 · R</kbd>
   <span>재생 · 정지</span><kbd>Space</kbd>
   <span>바람 · 프로파일</span><kbd>B · P</kbd>
   <span>전체 화면 · 도움말</span><kbd>F · H</kbd>
  </section>
  <section class="menu settings" hidden>
   <label>그래픽 API<select aria-label="그래픽 API"><option value="webgpu">WebGPU</option><option value="webgl2">WebGL 2</option></select></label>
   <label>원본 해상도<select aria-label="원본 해상도"><option value="1080">1920 × 1080</option><option value="2160">3840 × 2160</option></select></label>
  </section>
  <section class="menu catalogue" hidden></section>`
  const profiler = document.createElement('div')
  profiler.className = 'basalt-meter'
  profiler.hidden = true
  root.append(profiler)
  const find = (key: string) => hud.querySelector<HTMLElement>('.' + key)!
  const { api, h } = level.getState()
  const galleryLink = (id: number) => '../demos/?d=' + demoId(id) + '&api=' + api + '&h=' + h
  const full = () =>
    void (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen())
  let timer = 0
  function show() {
    hud.classList.remove('idle')
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      if (!hud.querySelector('.menu:not([hidden]),:focus-visible')) hud.classList.add('idle')
    }, 2100)
  }
  function panel(key?: string) {
    for (const el of hud.querySelectorAll<HTMLElement>('.menu'))
      el.hidden = !key || !el.classList.contains(key) || !el.hidden
    show()
  }
  function button(group: 'top' | 'bottom', id: keyof typeof icons, title: string, action: () => void) {
    const b = document.createElement('button')
    b.type = 'button'
    b.innerHTML = svg(id)
    b.title = b.ariaLabel = title
    b.onclick = () => {
      action()
      show()
    }
    find(group).append(b)
    return b
  }
  button('top', 'gallery', editor ? '에디터 예제' : '그래픽 데모', () => {
    if (editor) return location.assign('./?project=open')
    const list = find('catalogue')
    if (!list.children.length)
      for (const group of series) {
        const row = document.createElement('nav')
        row.ariaLabel = group.title
        for (const id of group.ids) {
          const link = thumbnail(id)
          link.href = galleryLink(id)
          link.ariaLabel = demoId(id)
          if (id === 22) {
            link.ariaCurrent = 'page'
            link.onclick = (e) => {
              e.preventDefault()
              panel()
            }
          }
          row.append(link)
        }
        list.append(row)
      }
    panel('catalogue')
  })
  const profile = button('top', 'profile', '프로파일 · P', () =>
    level.setProfile(!level.getState().profile),
  )
  button('top', 'settings', '렌더링 설정', () => panel('settings'))
  button('top', 'help', '조작법 · H', () => panel('shortcuts'))
  if (document.fullscreenEnabled) button('top', 'full', '전체 화면 · F', full)
  const pause = button('bottom', 'pause', '일시정지 · Space', () =>
    level.setPaused(!level.getState().paused),
  )
  const wind = button('bottom', 'wind', '바람 · B', () => level.setWind(!level.getState().wind))
  button('bottom', 'view', '시점 · 1–4', () => panel('shots'))
  button('bottom', 'reset', '시점 초기화 · R', () => level.setView(level.getState().view))
  const shots = views.map(({ label }, i) => {
    const b = document.createElement('button')
    b.textContent = i + 1 + '　' + label
    b.onclick = () => {
      level.setView(i + 1)
      panel()
    }
    find('shots').append(b)
    return b
  })
  const [backend, size] = hud.querySelectorAll('select')
  backend.value = api
  size.value = String(h)
  backend.onchange = size.onchange = () => {
    const url = new URL(location.href)
    const now = level.getState()
    for (const [k, v] of Object.entries({
      api: backend.value,
      h: size.value,
      view: now.view,
      paused: +now.paused,
      profile: +now.profile,
      wind: +now.wind,
      heightScale: now.heightScale,
      time: now.time,
    }))
      url.searchParams.set(k, String(v))
    location.replace(url)
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.repeat ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement
      )
        return
      if (e.code === 'Escape') panel()
      if (e.code === 'KeyH') panel('shortcuts')
      if (e.code === 'KeyF' && document.fullscreenEnabled) full()
      if (!editor && ['BracketLeft', 'BracketRight', 'PageUp', 'PageDown'].includes(e.code)) {
        e.preventDefault()
        location.assign(galleryLink(neighbor(22, ['PageUp', 'BracketLeft'].includes(e.code) ? -1 : 1)))
      }
    },
    { signal },
  )
  root.addEventListener('pointermove', show, { signal })
  root.addEventListener(
    'pointerdown',
    (e) => {
      if (e.target instanceof HTMLCanvasElement) panel()
    },
    { signal },
  )
  hud.addEventListener('focusin', show, { signal })
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  show()
  let prior = '',
    stamp = -Infinity
  return () => {
    const s = level.getState()
    const key = [s.paused, s.wind, s.profile, s.view, s.auto].join()
    if (prior !== key) {
      pause.innerHTML = svg(s.paused ? 'play' : 'pause')
      pause.ariaLabel = pause.title = s.paused ? '재생 · Space' : '일시정지 · Space'
      wind.ariaPressed = String(s.wind)
      profile.ariaPressed = String(s.profile)
      profiler.hidden = !s.profile
      shots.forEach((b, i) => (b.ariaPressed = String(i + 1 === s.view && (i !== 3 || s.auto))))
      prior = key
      stamp = -Infinity
    }
    if (s.profile && performance.now() - stamp >= 250) {
      stamp = performance.now()
      profiler.textContent = [
        (api === 'webgpu' ? 'WebGPU' : 'WebGL 2') + '    ' + (h * 16) / 9 + ' × ' + h,
        s.fps.toFixed(1) + ' FPS    P95  ' + s.p95.toFixed(1) + ' ms',
        'CPU   ' +
          s.cpu.toFixed(2) +
          ' ms    GPU   ' +
          (s.gpu === null ? '—' : s.gpu.toFixed(2) + ' ms'),
        'GPU 표본  ' + s.gpuSamples + '    드로우  ' + s.draws,
        '삼각형  ' + number.format(s.triangles),
        '제출 인스턴스  ' + number.format(s.instances),
        '섬 전체  암석 ' + number.format(s.rocks) + ' · 이삭 ' + number.format(s.plumes),
      ].join('\n')
    }
  }
}
