import { farComparison } from './far'
import { standalone } from './navigation'
import { scanChoices, scanModes, scanPolicy } from '../spatial-scan/choices'
import { catalogue, code, demos, passage } from './gallery'
import {
  api,
  busy,
  fullscreen,
  neighbor,
  panel,
  pass,
  pauseIcon,
  q,
  reveal,
  setupHud,
  showHud,
  size,
} from './hud'
import { createPanel } from './profile-panel'
import { renderDemo, viewport } from './runtime'

setupHud()
const profiler = createPanel()
// Keep the same fullscreen element across navigation. Drain a submitted frame before
// freeing its GPU resources. Superseded clicks never acquire the next device.
let current: AbortController | undefined
let transition = Promise.resolve()
let close: (() => Promise<void>) | undefined

function fail(error: unknown) {
  document.body.dataset.error = String(error)
  busy.className = 'error'
  busy.ariaLabel = String(error)
  busy.innerHTML = q('#reset').innerHTML
  busy.hidden = false
  console.error(error)
  reveal()
}
function openScene(url?: string, replace = false) {
  if (url && url !== location.search) {
    if (replace) history.replaceState(null, '', url)
    else history.pushState(null, '', url)
  }
  current?.abort()
  current = new AbortController()
  const { signal } = current
  const query = new URLSearchParams(location.search)
  const id = Number(query.get('d')?.replace(/^D/i, '') || 8)
  const destination = standalone(id, query)
  if (destination) {
    location.replace(destination)
    return
  }
  const item = catalogue.find((d) => d.id === id) ?? catalogue.find((d) => d.id === 8)!
  const scan = scanChoices.find((s) => s.id === item.id)
  const lighting = { policy: scanPolicy(query), edit: false }
  const sunset = item.id === 8 && (!query.has('d') || query.get('shot') === 'sunset')
  const scans = query.get('detail') !== 'off'
  api.value =
    query.get('api') === 'webgl2' || (!query.has('api') && !('gpu' in navigator)) ? 'webgl2' : 'webgpu'
  size.value = ['360', '540', '720', '1080', '2160'].includes(query.get('h') ?? '')
    ? query.get('h') + 'p'
    : '1080p'
  const compare = farComparison(item.id, query)
  for (const option of size.options) option.disabled = compare && parseInt(option.value) < 1080
  if (compare && parseInt(size.value) < 1080) size.value = '1080p'
  const link = (target: number, detail = true) =>
    '?d=' +
    code(target) +
    '&api=' +
    api.value +
    '&h=' +
    parseInt(size.value) +
    (scan && scanChoices.some((s) => s.id === target) ? '&renderer=' + lighting.policy : '') +
    (target === 8 && sunset ? '&shot=sunset' : '') +
    (detail ? '' : '&detail=off') +
    (query.get('far') === '1' ? '&far=1' : '') +
    (query.has('vg') ? '&vg=' + encodeURIComponent(query.get('vg')!) : '') +
    (profiler.active ? '&profile=1' : '')
  const go = (n: number) => openScene(link(n))
  api.onchange = size.onchange = () => openScene(link(item.id, scans), true)
  q('#detail').ariaPressed = String(scans)
  q('#detail').onclick = () => openScene(link(item.id, !scans), true)
  q('#reset').onclick = busy.onclick = () => openScene()
  pass.replaceChildren()
  document.title = code(item.id) + ' · ' + item.title + ' — Everlight'
  delete document.body.dataset.error
  delete document.body.dataset.demo
  document.body.dataset.frames = '0'
  busy.className = ''
  busy.ariaLabel = '장면 준비 중'
  busy.replaceChildren()
  busy.hidden = false
  pauseIcon(false)
  const actions: string[] = []
  function markLighting() {
    q('#controls')
      .querySelectorAll('button')
      .forEach((button, i) => {
        button.ariaPressed = String(
          scanModes[i] ? scanModes[i].policy === lighting.policy : lighting.edit,
        )
      })
  }
  const runAction = (i: number) => {
    if (!item.actions[i]) return
    if (scan) {
      const mode = scanModes[i]
      if (mode) {
        lighting.policy = mode.policy
        history.replaceState(null, '', link(item.id))
        for (const a of document.querySelectorAll<HTMLAnchorElement>('#strip a, #catalogue a')) {
          const url = new URL(a.href)
          if (url.searchParams.has('renderer')) url.searchParams.set('renderer', mode.policy)
          a.href = url.href
        }
      } else lighting.edit = !lighting.edit
      profiler.reset()
      markLighting()
    } else if (item === passage) {
      const sub = q<HTMLIFrameElement>('#screen iframe')
      if (!sub) return
      const longest = Math.max(...viewport())
      sub.src =
        '../../passage/index.html?embed=1&width=' +
        longest +
        '&api=' +
        api.value +
        ['&play=1', '', '&time=41.5'][i]
      sub.focus()
      panel()
    } else actions.push(item.actions[i])
  }
  profiler.scene(item.id)
  showHud(item, link, go, runAction)
  if (scan) markLighting()
  const shortcut = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLSelectElement) return
    const key = e.code
    reveal()
    if (key === 'Escape') {
      panel()
      return
    }
    const by =
      key === 'BracketLeft' || key === 'PageUp'
        ? -1
        : key === 'BracketRight' || key === 'PageDown'
          ? 1
          : 0
    if (!by && key !== 'KeyF' && key !== 'KeyG' && !key.startsWith('Digit')) return
    e.preventDefault()
    e.stopPropagation()
    if (e.repeat) return
    if (by) go(neighbor(item.id, by))
    else if (key === 'KeyG') profiler.toggle()
    else if (key === 'KeyF') void fullscreen()
    else runAction(Number(key.slice(5)) - 1)
  }
  window.addEventListener('keydown', shortcut, { signal, capture: true })
  transition = transition
    .then(async () => {
      const stop = close
      close = undefined
      if (stop) await stop()
      if (signal.aborted) return
      const screen = q('#screen')
      screen.replaceChildren()
      if (scan) {
        const { renderScan } = await import('./scan-player')
        if (!signal.aborted) close = await renderScan(scan, lighting, signal, profiler, fail)
        return
      }
      if (item === passage) {
        const sub = document.createElement('iframe')
        sub.title = passage.title
        sub.allow = 'autoplay'
        sub.onload = () => {
          if (signal.aborted || !sub.contentWindow) return
          const child = sub.contentWindow
          profiler.attach(child, signal)
          child.addEventListener('keydown', shortcut, { capture: true, signal })
          child.addEventListener('pointermove', reveal, { signal })
          child.addEventListener('pointerdown', () => panel(), { signal })
          sub.focus()
          busy.hidden = true
          document.body.dataset.demo = code(item.id)
        }
        // Return keyboard movement to Passage after using the parent's HUD.
        q('#stage').addEventListener(
          'click',
          (e) => {
            if (e.detail && !signal.aborted && (e.target as Element).closest('button')) sub.focus()
          },
          { signal },
        )
        screen.append(sub)
        runAction(0)
        return
      }
      close = await renderDemo(
        demos.find((d) => d.id === item.id)!,
        { signal, scans, sunset, actions, runAction, fail, profiler },
      )
    })
    .catch((error) => {
      if (!signal.aborted) fail(error)
    })
}
window.onpopstate = () => openScene()
openScene()
