import { series, neighbor, thumbnail, demoId } from '../demos/navigation'
import { readReach, bands, meadow } from './planting'
import { views, vantage } from './camera'
const el = (id: string) => document.getElementById(id)!
const opt = (id: string) => el(id) as HTMLSelectElement
const icons = {
  profile: 'M2 12h5l3-8 4 16 3-8h5',
  gallery: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  wind: 'M3 8h11c4 0 4-6 0-6-1.8 0-2.7 1.1-2.7 2.5M2 12h17c4.4 0 4.4-6 1-6M4 16h10c4 0 4 6 0 6-1.6 0-2.6-.9-2.6-2.2',
  sunlight:
    'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
  ambience: 'M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
  pause: 'M8 5v14M16 5v14',
  play: 'M6 4l13 8-13 8z',
  reset: 'M3 11a9 9 0 1 1 2 7M3 4v7h7',
  full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  tools:
    'M3 7h2m5 0h11M3 17h11m5 0h2M5 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0m9 10a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0',
  view: 'M2 7h5l2-3h6l2 3h5v13H2z M8 13a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
}
function icon(id: string, name: keyof typeof icons, title: string) {
  const a = el(id)
  a.innerHTML =
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    icons[name] +
    '"/></svg>'
  a.title = title
  a.ariaLabel = title
}

export function controls(query: URLSearchParams, backend: string, height: number) {
  const keys = new Set<string>()
  const stage = el('stage'),
    canvas = el('field')
  const startTime = Math.max(0, Math.min(3600, Number(query.get('time')) || 0))
  const ui = {
    revision: 0,
    strength: meadow.wind,
    sunlight: query.get('sun') !== '0',
    heights: bands.filter((b) => b.from === 0).map((b) => Number(b.height)),
    pose: vantage(1),
    paused: query.get('paused') === '1',
    wind: query.get('wind') !== '0',
    time: startTime,
    fast: false,
    number: 1,
  }
  let timer = 0
  function show() {
    stage.classList.remove('idle')
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      if (
        el('options').hidden &&
        el('catalogue').hidden &&
        el('shots').hidden &&
        !stage.querySelector(':focus-visible')
      )
        stage.classList.add('idle')
    }, 2400)
  }
  function panel(id = '') {
    for (const key of ['options', 'catalogue', 'shots']) el(key).hidden = key !== id || !el(key).hidden
    el('gallery').ariaExpanded = String(!el('catalogue').hidden)
    el('tools').ariaExpanded = String(!el('options').hidden)
    el('view').ariaExpanded = String(!el('shots').hidden)
    show()
  }
  function update() {
    icon('pause', ui.paused ? 'play' : 'pause', ui.paused ? '재생 · Space' : '일시정지 · Space')
    el('sunlight').ariaPressed = String(ui.sunlight)
    el('wind').ariaPressed = String(ui.wind)
    el('profile').ariaPressed = String(!el('profiler').hidden)
    el('shots')
      .querySelectorAll('button')
      .forEach((b, i) => (b.ariaPressed = String(i + 1 === ui.number)))
  }
  function select(n: number) {
    ui.number = n
    ui.revision++
    ui.pose = vantage(n)
    ui.fast = n === 6
    ui.time = startTime
    const url = new URL(location.href)
    url.searchParams.set('view', String(n))
    history.replaceState(null, '', url)
    panel()
    update()
  }
  views.forEach(([label], i) => {
    const b = document.createElement('button')
    b.title = b.ariaLabel = i + 1 + ' · ' + label
    b.innerText = String(i + 1)
    b.onclick = () => select(i + 1)
    el('shots').append(b)
  })
  const n = Number(query.get('view'))
  select(views[n - 1] ? n : 1)
  icon('gallery', 'gallery', '그래픽 데모')
  icon('sunlight', 'sunlight', '햇살과 산란광 · L')
  icon('ambience', 'ambience', '바람 소리 · M')
  icon('wind', 'wind', '바람 · G')
  icon('view', 'view', '시점 · 1–9')
  icon('profile', 'profile', '프로파일 · P')
  icon('tools', 'tools', '렌더링 설정')
  icon('reset', 'reset', '시점 초기화 · R')
  icon('full', 'full', '전체 화면 · F')
  const editor = query.get('sample') === 'wilderness'
  const galleryLink = (id: number) => '../demos/?d=' + demoId(id) + '&api=' + backend + '&h=' + height
  if (editor) icon('gallery', 'gallery', '에디터 예제')
  el('gallery').onclick = () => {
    if (editor) {
      location.assign('./?project=open')
      return
    }
    if (!el('catalogue').children.length) {
      for (const group of series) {
        const row = document.createElement('section')
        row.ariaLabel = group.title
        for (const id of group.ids) {
          const tile = thumbnail(id)
          tile.ariaLabel = demoId(id)
          if (id === 21) {
            tile.href = location.href
            tile.ariaCurrent = 'page'
            tile.onclick = (e) => {
              e.preventDefault()
              panel()
            }
          } else tile.href = galleryLink(id)
          row.append(tile)
        }
        el('catalogue').append(row)
      }
    }
    panel('catalogue')
  }
  el('profiler').hidden = query.get('profile') !== '1'
  el('pause').onclick = () => {
    ui.paused = !ui.paused
    ui.revision++
    update()
  }
  el('sunlight').onclick = () => {
    ui.sunlight = !ui.sunlight
    ui.revision++
    update()
  }
  el('wind').onclick = () => {
    ui.wind = !ui.wind
    ui.revision++
    update()
  }
  el('view').onclick = () => panel('shots')
  el('reset').onclick = () => select(ui.number)
  el('full').hidden = !document.fullscreenEnabled
  el('full').onclick = () =>
    void (document.fullscreenElement ? document.exitFullscreen() : stage.requestFullscreen())
  el('tools').onclick = () => panel('options')
  el('profile').onclick = () => {
    el('profiler').hidden = !el('profiler').hidden
    update()
  }
  opt('api').value = backend
  opt('reach').value = String(readReach(query))
  opt('size').value = String(height)
  el('backend').innerText = backend === 'webgpu' ? 'WebGPU' : 'WebGL 2'
  el('resolution').innerText = (height === 1080 ? '1920' : '3840') + ' × ' + height
  opt('api').onchange =
    opt('reach').onchange =
    opt('size').onchange =
      () => {
        const url = new URL(location.href)
        url.searchParams.set('api', opt('api').value)
        url.searchParams.set('reach', opt('reach').value)
        url.searchParams.set('sun', ui.sunlight ? '1' : '0')
        url.searchParams.set('wind', ui.wind ? '1' : '0')
        url.searchParams.set('paused', ui.paused ? '1' : '0')
        url.searchParams.set('h', opt('size').value)
        url.searchParams.set('profile', el('profiler').hidden ? '0' : '1')
        location.replace(url.href)
      }
  const shortcuts: Record<string, string> = {
    Space: 'pause',
    KeyF: 'full',
    KeyR: 'reset',
    KeyP: 'profile',
    KeyG: 'wind',
    KeyM: 'ambience',
    KeyL: 'sunlight',
  }
  addEventListener('keydown', (e) => {
    if (
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.target instanceof HTMLSelectElement ||
      e.target instanceof HTMLInputElement
    )
      return
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault()
    keys.add(e.code)
    if (e.repeat) return
    if (!editor && ['BracketRight', 'BracketLeft', 'PageDown', 'PageUp'].includes(e.code))
      location.assign(
        galleryLink(neighbor(21, e.code === 'BracketRight' || e.code === 'PageDown' ? 1 : -1)),
      )
    if (shortcuts[e.code]) el(shortcuts[e.code]).click()
    if (e.code === 'KeyV') select((ui.number % views.length) + 1)
    if (/^Digit[1-9]$/.test(e.code)) select(Number(e.code.slice(5)))
    if (e.code === 'Escape') panel()
    if (/^Key[WASDQE]$|^Arrow/.test(e.code)) ui.fast = false
  })
  let drag: number | undefined,
    x = 0,
    y = 0,
    sx = 0,
    sz = 0
  addEventListener('keyup', (e) => keys.delete(e.code))
  addEventListener('blur', () => {
    keys.clear()
    sx = sz = 0
    drag = undefined
  })
  stage.addEventListener('pointermove', show)
  stage.addEventListener('pointerdown', show)
  stage.addEventListener('click', (e) => {
    if (e.detail && document.activeElement instanceof HTMLButtonElement) document.activeElement.blur()
  })
  canvas.onpointerdown = (e) => {
    panel()
    ui.fast = false
    drag = e.pointerId
    x = e.clientX
    y = e.clientY
    canvas.setPointerCapture(drag)
    canvas.classList.add('drag')
  }
  canvas.onpointermove = (e) => {
    if (e.pointerId !== drag) return
    ui.pose.yaw += (e.clientX - x) * 0.0026
    ui.pose.pitch -= (e.clientY - y) * 0.0026
    x = e.clientX
    y = e.clientY
  }
  canvas.onlostpointercapture = () => {
    drag = undefined
    canvas.classList.remove('drag')
  }
  canvas.onwheel = (e) => {
    e.preventDefault()
    ui.fast = false
    ui.pose.height *= Math.exp(-e.deltaY * 0.0019)
  }
  const stick = el('stick')
  stick.onpointerdown = (e) => {
    stick.setPointerCapture(e.pointerId)
    ui.fast = false
  }
  stick.onpointermove = (e) => {
    if (!stick.hasPointerCapture(e.pointerId)) return
    const r = stick.getBoundingClientRect()
    sx = Math.min(1, Math.max(-1, (e.clientX - r.left - r.width * 0.5) / 33))
    sz = Math.min(1, Math.max(-1, (r.top + r.height * 0.5 - e.clientY) / 33))
    stick.children[0].setAttribute('style', 'transform:translate(' + sx * 29 + 'px,' + -sz * 29 + 'px)')
  }
  stick.onlostpointercapture = () => {
    sx = sz = 0
    stick.children[0].removeAttribute('style')
  }
  const axis = (pos: string, neg: string) => +keys.has(pos) - +keys.has(neg)
  function advance(dt: number) {
    const p = ui.pose
    if (!ui.paused) ui.time += dt
    p.yaw += dt * axis('ArrowRight', 'ArrowLeft')
    p.pitch = Math.max(-1.54, Math.min(1.48, p.pitch + dt * axis('ArrowUp', 'ArrowDown')))
    const boost = keys.has('ShiftLeft') || keys.has('ShiftRight')
    const speed = boost ? 42 : Math.min(25, 2.5 + p.height * 0.22)
    p.height = Math.max(
      0.17,
      Math.min(500, p.height + axis('KeyE', 'KeyQ') * dt * (boost ? 32 : 3 + p.height * 0.3)),
    )
    const side = axis('KeyD', 'KeyA') + sx,
      walk = axis('KeyW', 'KeyS') + sz
    const m = (dt * speed) / Math.max(1, Math.hypot(side, walk))
    const march = walk * m
    p.x += Math.sin(p.yaw) * march + Math.cos(p.yaw) * side * m
    p.z += Math.cos(p.yaw) * march - Math.sin(p.yaw) * side * m
  }
  update()
  show()
  return { ui, advance }
}
