import { catalogue, code } from './gallery'
import { actionIcon } from './action-icons'
import { hasScans } from './scanned'

export const q = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!
export const api = q<HTMLSelectElement>('#api'),
  size = q<HTMLSelectElement>('#size'),
  pass = q<HTMLSelectElement>('#pass'),
  busy = q('#busy'),
  root = q('#stage')

const icons = {
  profile: 'M2 12h5l3-8 4 16 3-8h5',
  prev: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  list: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  pause: 'M8 5v14M16 5v14',
  play: 'M6 4l13 8-13 8z',
  reset: 'M3 11a9 9 0 1 1 2 7M3 4v7h7',
  full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  shrink: 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5',
  actions:
    'M3 7h2m5 0h11M3 17h11m5 0h2M5 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0m9 10a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0',
  tools:
    'M10 3h4l.6 2.1 2 .9 2.1-.9 2.2 3.7-1.6 1.7v3l1.6 1.7-2.2 3.7-2.1-.9-2 .9L14 21h-4l-.6-2.1-2-.9-2.1.9-2.2-3.7 1.6-1.7v-3L3.1 8.8l2.2-3.7 2.1.9 2-.9z M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  snap: 'M3 7h4l1.7-3h6.6L17 7h4v13H3zM8 13a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  replay: 'M3 11a9 9 0 1 1 2 7M3 4v7h5M11 9l4 3-4 3z',
  save: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  api: 'M5 5h14v14H5z M9 9h6v6H9z M9 5V2m6 3V2M9 22v-3m6 3v-3M5 9H2m3 6H2m20-6h-3m3 6h-3',
  size: 'M2 4h20v13H2zM12 17v3m-5 0h10',
  pass: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  detail: 'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5m0-5-9 5M3 12l9 5 9-5',
  boost: 'M5 12l7-7 7 7M5 19l7-7 7 7',
  brake: 'M5 12a7 7 0 1 0 14 0 7 7 0 1 0-14 0M4 5Q-1 12 4 19M20 5q5 7 0 14M12 8v4m0 3v.2',
  interact:
    'M6 12V8a1.5 1.5 0 0 1 3 0v3-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v5-3a1.5 1.5 0 0 1 3 0v7a6 6 0 0 1-6 6h-1q-3 0-5-3l-3-5q-1-3 2-2l3 4',
}
const svg = (name: keyof typeof icons) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' +
  (name === 'pause' ? 3 : 1.7) +
  '" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  icons[name] +
  '"/></svg>'
function icon(id: string, name: keyof typeof icons, label: string) {
  const el = q('#' + id)
  el.innerHTML = svg(name)
  el.setAttribute('aria-label', label)
}

export function pauseIcon(paused: boolean) {
  icon('pause', paused ? 'play' : 'pause', paused ? '계속하기' : '일시정지')
}
const panels = ['tools', 'actions', 'list'].map((id) => q('#' + id))
let idle = 0
export function reveal() {
  root.classList.remove('idle')
  clearTimeout(idle)
  idle = window.setTimeout(() => {
    if (
      panels.some((button) => button.ariaExpanded === 'true') ||
      root.querySelector('.hud :focus-visible') ||
      busy.classList.contains('error')
    )
      return
    root.classList.add('idle')
  }, 3500)
}
export function panel(open?: HTMLElement) {
  for (const button of panels) {
    const show = button === open
    button.ariaExpanded = String(show)
    q('#' + button.getAttribute('aria-controls')).hidden = !show
  }
  reveal()
}

export async function fullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else if (document.fullscreenEnabled) await root.requestFullscreen()
  } catch (error) {
    console.warn(error)
  }
}

export function setupHud() {
  for (const el of root.querySelectorAll('button[id],select[id]')) {
    const markup = svg(el.id === 'profile-save' ? 'save' : (el.id as keyof typeof icons))
    if (el instanceof HTMLSelectElement) el.insertAdjacentHTML('beforebegin', markup)
    else el.innerHTML = markup
  }
  for (const button of panels)
    button.onclick = () => panel(button.ariaExpanded === 'true' ? undefined : button)
  q('#full').hidden = !document.fullscreenEnabled
  q('#full').onclick = () => void fullscreen()
  document.onfullscreenchange = () => {
    const active = !!document.fullscreenElement
    icon('full', active ? 'shrink' : 'full', active ? '전체 화면 나가기' : '전체 화면')
    reveal()
  }
  root.addEventListener('pointermove', reveal)
  root.addEventListener('pointerdown', (e) => {
    if (!(e.target as Element).closest('.hud')) panel()
    else reveal()
  })
  root.addEventListener('focusin', reveal)
  root.addEventListener('focusout', reveal)
  root.addEventListener('click', (e) => {
    if (e.detail && document.activeElement instanceof HTMLButtonElement) document.activeElement.blur()
  })
}

export const series = [
  { title: '풍경과 빛', ids: [8, 6, 1, 21, 13, 19, 20] },
  { title: '렌더링 비교', ids: [4, 7, 2, 5, 10, 16] },
  { title: '엔진 기능 시험', ids: [3, 11, 12, 14, 15, 17, 18] },
]
export function neighbor(id: number, by: number) {
  const { ids } = series.find((s) => s.ids.includes(id))!
  return ids[(ids.indexOf(id) + by + ids.length) % ids.length]
}

export function showHud(
  item: (typeof catalogue)[number],
  link: (id: number) => string,
  go: (id: number) => void,
  action: (index: number) => void,
) {
  panel()
  root.classList.toggle('embedded', item.id === 13)
  for (const sel of ['#pause', 'label[for=pass]', '#replay', '#save', '#snap'])
    q(sel).hidden = item.id === 13
  const expedition = item.id === 19 || item.id === 20
  q('#interact').hidden = true
  icon('boost', expedition ? 'brake' : 'boost', expedition ? '제동' : '빠르게 이동')
  q('#detail').hidden = !hasScans(item.id)
  q('#prev').onclick = () => go(neighbor(item.id, -1))
  q('#next').onclick = () => go(neighbor(item.id, 1))
  q('#controls').replaceChildren(
    ...item.actions.map((label, index) => {
      const b = document.createElement('button')
      b.ariaLabel = label
      b.innerHTML = actionIcon(item.id, index)
      b.onclick = () => action(index)
      return b
    }),
  )
  const thumb = (id: number) => {
    const entry = catalogue.find((d) => d.id === id)!
    const a = document.createElement('a')
    a.ariaLabel = code(id) + ' ' + entry.title
    a.href = link(id)
    if (id === item.id) a.ariaCurrent = 'page'
    // Omit the old captions baked into the bottom of the original captures.
    if ([13, 19, 20].includes(id)) a.className = 'crop'
    const img = document.createElement('img')
    img.src =
      id === 21
        ? new URL('../meadow/preview.jpg', import.meta.url).href
        : new URL(`../../../docs/features/graphics/v1/demos/frames/${code(id)}.jpg`, import.meta.url)
            .href
    img.alt = ''
    a.append(img)
    a.onclick = (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      e.preventDefault()
      if (id !== item.id) go(id)
      else panel()
    }
    return a
  }
  q('#catalogue').replaceChildren(
    ...series.map(({ title, ids }) => {
      const group = document.createElement('section')
      group.ariaLabel = title
      group.append(...ids.map(thumb))
      if (ids.includes(item.id)) q('#strip').replaceChildren(...ids.map(thumb))
      return group
    }),
  )
}
