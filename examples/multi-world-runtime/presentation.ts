import type {
  WorldRuntime,
  WorldView,
  WorldHandle,
  MountView,
  WorldInspection,
} from 'everlight-engine/worlds'
import { renderer, assetHost, tactical, type Asset } from './render.js'

export const el = <T extends HTMLElement = HTMLElement>(name: string) =>
  document.getElementById(name) as T
export function timecode(t: number) {
  const units = Math.round(t * 100)
  const pair = (n: number) => String(n).padStart(2, '0')
  return (
    pair(Math.floor(units / 6000)) + ':' + pair(Math.floor(units / 100) % 60) + '.' + pair(units % 100)
  )
}
export const helms = ['', '붉은 깃', '황금 날개', '산양 뿔']
export const options = [...document.querySelectorAll<HTMLButtonElement>('[data-helmet]')]
export function setText(id: string, label: string) {
  const element = el(id)
  if (element.textContent !== label) element.textContent = label
}
export function showTime(id: string, time: number) {
  const node = el(id)
  node.dataset.time = String(time)
  setText(id, timecode(time))
}

export function mountViews(
  live: WorldRuntime<Asset>,
  resources: ReturnType<typeof assetHost>,
  notice: (text: string) => void,
  resolve: (definition: string) => WorldHandle | undefined,
) {
  const canvas = el<HTMLCanvasElement>('gpu')
  let device: ReturnType<typeof renderer> | undefined
  try {
    if (
      !canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'high-performance' })
    )
      throw Error('WebGL 2 unavailable')
    device = renderer(canvas, resources)
  } catch {
    notice('WebGL을 사용할 수 없어 전술 지도로 전환했습니다.')
  }
  const map = el<HTMLCanvasElement>('tactics')
  let mapMode = !device,
    inset = false,
    portrait = true,
    lost = false
  const views = new Map<string, { owner: WorldHandle; view?: WorldView }>()
  const buttons = (id: string) => el<HTMLButtonElement>(id)
  function drop(id: string) {
    const current = views.get(id)
    if (!current) return
    views.delete(id)
    if (current.view && live.list().includes(current.owner)) live.closeView(current.view)
  }
  function bind(
    id: string,
    owner: WorldHandle | undefined,
    camera: string,
    target: WorldView['target'],
    mount: MountView<Asset> | undefined,
    needsModel = true,
  ) {
    const existing = views.get(id)
    if (existing && (existing.owner !== owner || !mount)) drop(id)
    if (!owner || !mount || views.has(id)) return
    const entry: { owner: WorldHandle; view?: WorldView } = { owner }
    views.set(id, entry)
    void live
      .openView(owner, { id, camera, target, assets: needsModel ? ['knight', 'cloth'] : [] }, mount)
      .then((view) => {
        if (views.get(id) !== entry) {
          if (live.list().includes(owner)) live.closeView(view)
          return
        }
        entry.view = view
      })
      .catch((error) => {
        if (views.get(id) !== entry) return
        views.delete(id)
        notice(String(error))
      })
  }
  function refresh() {
    const [game, preview, ui] = ['battle', 'preview', 'menu'].map(resolve)
    const flat = mapMode || lost
    const fallback = el('portrait-flat')
    fallback.hidden = !!device && !lost
    el('equipment').hidden = !portrait || !preview
    el('reopen').hidden = portrait || !preview
    el('inset').hidden = !inset || flat || !game
    map.hidden = !flat || !game
    buttons('toggle-camera').disabled = flat || !device || !game
    buttons('toggle-map').disabled = !device || lost
    buttons('toggle-map').setAttribute('aria-pressed', String(flat))
    buttons('toggle-camera').setAttribute('aria-pressed', String(inset && !flat))
    bind('battle', game, 'duel', 'display', flat ? undefined : device?.mount(el('field')))
    bind(
      'preview',
      preview,
      'portrait',
      'texture',
      portrait && !lost ? device?.mount(el('portrait')) : undefined,
    )
    bind(
      'helmet',
      preview,
      'armory',
      'display',
      portrait && !fallback.hidden
        ? () => {
            let last = 0
            return {
              draw({ values }: WorldInspection) {
                const helm = values['Knight.helm']
                if (last === helm) return
                const icon = options[helm - 1]?.querySelector('svg')
                if (icon) fallback.replaceChildren(icon.cloneNode(true))
                last = helm
              },
              dispose() {
                fallback.replaceChildren()
              },
            }
          }
        : undefined,
      false,
    )
    bind(
      'watchtower',
      game,
      'watchtower',
      'texture',
      inset && !flat ? device?.mount(el('inset')) : undefined,
    )
    bind('tactical', game, 'overhead', 'display', flat ? () => tactical(map) : undefined, false)
    bind(
      'rack',
      ui,
      'layout',
      'display',
      () => ({
        draw({ values }: WorldInspection) {
          for (const [i, item] of options.entries()) {
            const selected = values['Rack.helm'] === i + 1
            if (item.getAttribute('aria-pressed') !== String(selected))
              item.setAttribute('aria-pressed', String(selected))
            item.classList.toggle('worn', values['Rack.confirmed'] === i + 1)
          }
        },
        dispose() {},
      }),
      false,
    )
  }
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    lost = true
    refresh()
    notice('그래픽 장치 복구 중')
  })
  canvas.addEventListener('webglcontextrestored', () => {
    lost = false
    refresh()
    notice('그래픽 장치 복구 완료')
  })
  buttons('hide-preview').onclick = () => {
    portrait = false
    refresh()
  }
  buttons('reopen').onclick = () => {
    portrait = true
    refresh()
  }
  buttons('toggle-map').onclick = () => {
    mapMode = !mapMode
    refresh()
  }
  buttons('toggle-camera').onclick = () => {
    inset = !inset
    refresh()
  }
  refresh()
  return {
    refresh,
    ready: () => [...views.values()].every((entry) => entry.view),
    draw() {
      if (!lost) device?.begin()
      for (const { view } of views.values()) if (view) live.render(view)
    },
    summary() {
      return {
        device: device?.device ?? 'Canvas 2D',
        created: resources.created,
        released: resources.released,
        render: device?.info(),
      }
    },
    dispose() {
      for (const name of views.keys()) drop(name)
      device?.dispose()
    },
  }
}
