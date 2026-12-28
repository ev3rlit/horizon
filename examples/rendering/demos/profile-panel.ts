import { q, api } from './hud'
import { timeline, windowSize, type Observation } from './profile'
import { code } from './gallery'

const fmt = (value: number | null | undefined) => (value == null ? '—' : value.toFixed(1))
const number = new Intl.NumberFormat('en-US')
const rows = [
  ['cpu', 'CPU'],
  ['wait', '대기'],
  ['gpu', 'GPU'],
  ['draw', 'Draw'],
  ['tris', '삼각형'],
  ['passes', '패스'],
] as const

export function createPanel() {
  const panel = q('#profiler')
  const button = q('#profile')
  const timelineData = timeline()
  let enabled = false
  let scene = 0,
    lastUpdate = -Infinity
  let child: Window | null = null
  const fields = new Map<string, HTMLElement>()
  function set(id: string, value: string) {
    const el = fields.get(id)!
    if (el.textContent !== value) el.textContent = value
  }
  function field(id: string, tag = 'span') {
    const el = document.createElement(tag)
    fields.set(id, el)
    return el
  }
  const title = q('#profile-title')
  title.append(field('fps', 'strong'), ' FPS', field('p95'))
  const grid = q('#profile-grid')
  for (const [id, name] of rows) {
    const cell = document.createElement('div')
    if (id === 'gpu') cell.append(field('timer'), field(id, 'b'))
    else if (id === 'tris') cell.append(field('triangleLabel'), field(id, 'b'))
    else cell.append(name, field(id, 'b'))
    grid.append(cell)
  }
  const detail = document.createElement('div')
  detail.id = 'profile-geometry'
  detail.hidden = true
  grid.after(detail)
  const costs = q('#profile-costs')
  for (let i = 0; i < 3; i++) {
    const row = document.createElement('div')
    row.append(field('pass' + i), field('cost' + i))
    costs.append(row)
  }
  const chart = document.querySelector<SVGPathElement>('#profile-line')!
  const gpu = q<HTMLButtonElement>('[data-cost="GPU"]')
  const cpu = q<HTMLButtonElement>('[data-cost="CPU"]')
  let prefer: 'GPU' | 'CPU' = 'GPU'
  gpu.onclick = () => {
    prefer = 'GPU'
    paint()
  }
  cpu.onclick = () => {
    prefer = 'CPU'
    paint()
  }
  function reset() {
    timelineData.reset()
    lastUpdate = -Infinity
    panel.dataset.samples = '0'
    detail.hidden = true
    for (const key of fields.keys()) set(key, '—')
    chart.setAttribute('d', '')
    q('#profile-scope').textContent =
      code(scene) + ' · ' + (api.value === 'webgpu' ? 'WebGPU' : 'WebGL 2')
    set('triangleLabel', '삼각형')
    set('timer', api.value === 'webgpu' ? 'GPU' : 'GPU 쿼리')
    q('#profile-split').hidden = scene !== 4
    q('#profile-count').textContent = 'ms'
    gpu.disabled = cpu.disabled = true
    gpu.ariaPressed = cpu.ariaPressed = 'false'
    q('#profile-legend').textContent = '측정 대기'
    q<HTMLButtonElement>('#profile-save').disabled = true
  }
  function record(value: Observation) {
    if (!enabled || document.hidden) return
    timelineData.record(value)
    if (value.now - lastUpdate < 250) return
    if (paint()) lastUpdate = value.now
  }
  function paint() {
    const { samples, size, summary: s } = timelineData.read(prefer)
    if (!s) return false
    cpu.disabled = false
    gpu.disabled = !samples.some((row) => Object.keys(row.gpuPass).length)
    gpu.ariaPressed = String(s.passSource === 'GPU')
    cpu.ariaPressed = String(s.passSource === 'CPU')
    const last = samples[samples.length - 1]
    panel.dataset.samples = String(samples.length)
    q<HTMLButtonElement>('#profile-save').disabled = false
    set('fps', fmt(s.fps))
    set('p95', fmt(s.ms) + ' ms  ·  P95 ' + fmt(s.p95))
    set('cpu', fmt(s.cpu))
    set('gpu', fmt(s.gpu))
    set('wait', fmt(s.wait))
    set('draw', number.format(last.draws))
    const camera = last.geometry && last.cameraTriangles
    set('triangleLabel', camera !== undefined ? '카메라 △' : '삼각형')
    set(
      'tris',
      camera !== undefined
        ? number.format(camera)
        : last.uncounted && !last.triangles
          ? '—'
          : number.format(last.triangles) + (last.uncounted ? '+' : ''),
    )
    set('passes', String(last.passes))
    const g = last.geometry
    detail.hidden = !g
    if (g) {
      const ratio = Math.round((100 * g.selectedTriangles) / g.sourceTriangles)
      const raster =
        g.path === 'hybrid'
          ? '\nSW ' +
            number.format(g.rasterTriangles ?? 0) +
            ' △ · ' +
            number.format(g.rasterPixels ?? 0) +
            ' px' +
            (g.rasterTiles
              ? ' · ' +
                number.format(g.rasterTiles.active) +
                '/' +
                number.format(g.rasterTiles.capacity) +
                ' tiles' +
                (g.rasterTiles.overflow ? ' → HW' : '')
              : '')
          : ''
      detail.textContent = `VG ${g.path.toUpperCase()} · ${g.resident}/${g.total} · ${(g.residentBytes / 1048576).toFixed(2)} MiB · ${ratio}%${g.pending ? ' · ↓' + g.pending : ''}${raster}`
    }
    // 60 Hz guide at 16.67 ms. Only the plotted height is clipped.
    chart.setAttribute(
      'd',
      samples
        .map(
          (v, i) => 'M' + (windowSize - samples.length + i) + ' 50V' + Math.max(0, 50 - v.ms).toFixed(1),
        )
        .join(''),
    )
    q('#profile-count').textContent = size.join('×') + '  ·  ms'
    q('#profile-legend').textContent = 'GPU ' + s.gpuSamples + '/' + samples.length
    for (let i = 0; i < 3; i++) {
      set('pass' + i, s.top[i]?.name ?? '')
      set('cost' + i, s.top[i] ? s.top[i].ms.toFixed(2) : '')
    }
    return true
  }
  function sync() {
    panel.hidden = !enabled
    button.ariaPressed = String(enabled)
    if (child) child.document.documentElement.dataset.profile = enabled ? 'on' : 'off'
    reset()
  }
  function toggle() {
    enabled = !enabled
    const url = new URL(location.href)
    if (enabled) url.searchParams.set('profile', '1')
    else url.searchParams.delete('profile')
    history.replaceState(null, '', url)
    for (const a of document.querySelectorAll<HTMLAnchorElement>('#strip a, #catalogue a')) {
      const link = new URL(a.href)
      if (enabled) link.searchParams.set('profile', '1')
      else link.searchParams.delete('profile')
      a.href = link.href
    }
    sync()
  }
  button.onclick = toggle
  q('#profile-save').onclick = () => {
    const data = {
      id: code(scene),
      api: api.value,
      view: scene === 4 ? 'shared+A+B' : 'single',
      loop: scene === 4 ? 'A+B' : 'single',
      gpuSource: api.value === 'webgpu' ? 'timestamp-union' : 'elapsed-query',
      ...timelineData.read(prefer),
    }
    const a = document.createElement('a')
    a.download = data.id + '-' + data.api + '-profile.json'
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }))
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1500)
  }
  document.addEventListener('visibilitychange', reset)
  return {
    get active() {
      return enabled
    },
    scene(id: number) {
      enabled = new URLSearchParams(location.search).get('profile') === '1'
      scene = id
      child = null
      sync()
    },
    attach(win: Window, signal: AbortSignal) {
      child = win
      win.addEventListener(
        'everlight-frame',
        (event) => record((event as CustomEvent<Observation>).detail),
        { signal },
      )
      win.addEventListener('everlight-reset', reset, { signal })
      sync()
    },
    toggle,
    reset,
    record,
  }
}
export type ProfilePanel = ReturnType<typeof createPanel>
