import {
  createGPU,
  mountGPU,
  marker,
  hitFrame,
  worldPanel,
  panelPoint,
  worldInput,
  type Backend,
  type SurfaceView,
  type UIFrame,
  type UIItem,
  type WorldLayer,
} from '../packages/game-ui/src/gpu'
import { mountDOM } from '../packages/game-ui/src/dom'
import { mountCanvas } from '../packages/game-ui/src/canvas-v3'
import { clipPoint, depthAt, hitPanel } from '../packages/game-ui/src/spatial'
import { projectMarker } from 'everlight-engine/ui'

import cases from '../docs/features/semantic-spatial-interface/v3/contract-cases.json'

const base = { run: 'game', generation: 1, view: 'driver', frame: 0 }
const viewport = { left: 0, top: 0, width: 1920, height: 1080 }
const stamp = (frame: number) => ({
  ...base,
  frame,
  inputStamp: frame,
  sourceRevision: 1,
  layoutRevision: 1,
  scale: 1,
})
const controls: UIFrame = {
  width: 400,
  height: 200,
  items: [
    {
      key: 'meter',
      kind: 'rect',
      color: '#404040',
      x: 24,
      y: 64,
      width: 320,
      height: 24,
      role: 'meter',
      name: '내구도',
      value: 75,
      max: 100,
    },
    { key: 'fill', kind: 'rect', color: '#c0c0c0', x: 24, y: 64, width: 240, height: 24 },
    {
      key: 'inspect',
      kind: 'control',
      role: 'button',
      name: '상세',
      action: 'inspect',
      text: '상세',
      x: 24,
      y: 120,
      width: 80,
      height: 40,
      color: '#333333',
    },
    ...['판매', '닫기'].map((name, i): UIItem => ({
      key: i ? 'close' : 'sell',
      kind: 'control',
      role: 'button',
      action: i ? 'close' : 'sell',
      name,
      text: name,
      disabled: i === 0,
      x: 120 + i * 96,
      y: 120,
      width: 80,
      height: 40,
      color: '#333333',
    })),
  ],
}
const screen = document.querySelector('canvas')!
const root = document.createElement('div')
document.body.append(root)
document.body.style.cssText = 'margin:0;background:#000'
screen.style.display = 'block'
let seq = 0
let driver: Awaited<ReturnType<typeof createGPU>>
let attached: { dispose(): void | Promise<void> } | undefined
let events = 0
let font: string
let mode: Backend
let rayAt: ((x: number, y: number) => { origin: number[]; direction: number[] }) | undefined
let pointerVisible = false
const done = () => new Promise(requestAnimationFrame)
const solid = (
  key: string,
  x: number,
  y: number,
  width: number,
  height: number,
  color: string,
): UIItem => ({ key, x, y, width, height, color, kind: 'rect' })
async function init(input: { font: string; svg: string }) {
  font = 'Reference Plex'
  const f = new FontFace(font, 'url(data:font/woff2;base64,' + input.font + ')')
  document.fonts.add(await f.load())
  await document.fonts.ready
  if (!document.fonts.check('20px "Reference Plex"')) throw Error('reference font unavailable')
  screen.width = 400
  screen.height = 200
  screen.style.display = 'none'
  root.innerHTML = input.svg.replace(/<style>[\s\S]*?<\/style>/, '')
  await done()
}
async function open(backend: Backend) {
  root.replaceChildren()
  screen.style.display = 'block'
  mode = backend
  driver = await createGPU(screen, mode)
  seq = 0
  events = 0
  return driver.adapter
}
async function show(frame: UIFrame, world?: WorldLayer) {
  const { present, ...info } = await driver.draw(frame, world)
  await done()
  if (!present(stamp(++seq))) throw Error('presentation mismatch')
  return info
}
function reference(value = 75) {
  screen.width = 400
  screen.height = 200
  const clip = [24, 64, 320, 24] as const
  const frame: UIFrame = {
    width: 400,
    height: 200,
    items: [
      solid('background', 0, 0, 400, 200, '#000000'),
      {
        ...solid('label', 24, 20, 160, 32, '#fff'),
        kind: 'text',
        text: value + '%',
        font: '20px "' + font + '"',
        baseline: 44,
      },
      { ...solid('track', 20, 60, 330, 38, '#404040'), clip },
      { ...solid('fill', 24, 64, 3.2 * value, 30, '#c0c0c0'), clip },
      {
        ...solid('icon', 352, 64, 24, 24, '#fff'),
        kind: 'icon',
        points: cases.display.icon as [number, number][],
      },
    ],
  }
  return show(frame)
}
const clear = new Float32Array(960 * 540)
async function move(x: number) {
  if (screen.width !== 1920 || screen.height !== 1080) {
    screen.width = 1920
    screen.height = 1080
  }
  const stable = [1, 0, 0, 0, 0, 16 / 9, 0, 0, 0, 0, 0, -1, -x, 0, 0.1, 0]
  const sampled = stable.slice()
  sampled[12] += seq % 2 === 0 ? 0.001 : -0.001
  const view: SurfaceView = {
    ...base,
    frame: seq + 1,
    stable,
    sampled,
    eye: [x, 0, 0],
    viewport,
    renderExtent: [960, 540],
  }
  const point = marker(view, [0, 0, -5], { ...view, width: 960, height: 540, values: clear })!
  const info = await show({
    width: 1920,
    height: 1080,
    items: [
      solid('marker', point.x - 5, point.y - 5, 10, 10, '#ffffff'),
      {
        ...solid('number', point.x - 20, point.y - 42, 60, 32, '#fff'),
        kind: 'text',
        font: '20px "' + font + '"',
        text: '75%',
      },
    ],
  })
  return { ...info, point }
}
const markerClicks: { frame: number; key?: string; x: number; y: number }[] = []
async function scaledMarker({ x, hidden }: { x: number; hidden: boolean }) {
  const viewport = { left: 100, top: 50, width: 800, height: 600 }
  screen.style.cssText = 'display:block;position:absolute;left:100px;top:50px;width:800px;height:600px'
  if (screen.width !== 1600 || screen.height !== 1200) {
    screen.width = 1600
    screen.height = 1200
  }
  const stable = [1, 0, 0, 0, 0, 4 / 3, 0, 0, 0, 0, 0, -1, -x, 0, 0.1, 0]
  const sampled = stable.slice()
  sampled[12] += seq % 2 === 0 ? 0.001 : -0.001
  const view: SurfaceView = {
    ...base,
    frame: seq + 1,
    stable,
    sampled,
    viewport,
    renderExtent: [960, 540],
    eye: [x, 0, 0],
  }
  const depth = {
    ...base,
    frame: view.frame,
    width: 960,
    height: 540,
    values: hidden ? new Float32Array(clear.length).fill(0.95) : clear,
  }
  const point = marker(view, [0, 0, -5], depth)
  const frame: UIFrame = {
    width: 800,
    height: 600,
    items: point
      ? [
          {
            ...solid(
              'marker',
              point.x - viewport.left - 5,
              point.y - viewport.top - 5,
              10,
              10,
              '#ffffff',
            ),
            action: 'inspect',
            name: '차량 정보',
          },
        ]
      : [],
  }
  const { present, ...cost } = await driver.draw(frame)
  await done()
  if (!present({ ...stamp(++seq), scale: 2, layoutRevision: 2 })) throw Error('scaled frame not shown')
  const record = driver.displayed!
  screen.onclick = (e) => {
    if (driver.displayed !== record || record.frame !== depth.frame) return
    const key = hitFrame(frame, { x: e.offsetX, y: e.offsetY })?.action
    markerClicks.push({ frame: record.frame, key, x: e.clientX, y: e.clientY })
  }
  return { ...cost, record, point }
}
let gestures: ReturnType<typeof worldInput> | undefined
const changes: number[] = []
async function panel(kind: string) {
  screen.onclick = null
  screen.style.cssText = 'display:block'
  screen.width = 400
  screen.height = 200
  const s = Math.sin(0.35),
    c = Math.cos(0.35)
  const right = [-2 * c, 0, -2 * s]
  const down = [0, -1, 0]
  const panel = worldPanel([c, 0.5, -3 + s], right, down)
  const p = panelPoint(panel, kind === 'outside' ? 1.1 : 0.25, 0.75)
  const stable = [-2, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, -1, 0, 0, 1.5, 0]
  const target = panelPoint(panel, 0.25, 0.75)
  stable[8] = (-2 * target[0]) / -target[2] - (134 / 200 - 1)
  stable[9] = (4 * target[1]) / -target[2] - (1 - 138 / 100)
  const local = { left: 0, top: 0, width: 400, height: 200 }
  const point = projectMarker(clipPoint(stable, p), local)!
  const eye = [0, 0, kind === 'back' ? -6 : 0]
  const view: SurfaceView = {
    ...base,
    frame: seq + 1,
    stable,
    sampled: stable,
    eye,
    viewport: local,
    renderExtent: [200, 100],
  }
  const depth = new Float32Array(200 * 100)
  if (kind === 'occluded') depth.fill(0.95)
  if (kind === 'noDepth') depth.fill(NaN)
  const world: WorldLayer = {
    panel,
    view,
    depth: {
      ...base,
      frame: kind === 'otherFrame' ? seq : view.frame,
      width: 200,
      height: 100,
      values: depth,
    },
  }
  const frame: UIFrame = {
    width: 400,
    height: 200,
    items: [
      {
        ...solid(
          'apply',
          kind === 'brightness' ? 35 : 76,
          130,
          kind === 'brightness' ? 100 : 48,
          40,
          '#ffffff',
        ),
        ...(kind === 'brightness' ? { role: 'slider', min: 0, max: 100, value: 40, step: 1 } : {}),
        kind: 'control',
        action: 'apply',
        name: '밝기 적용',
      },
    ],
  }
  const info = await show(frame, world)
  rayAt = (x, y) => ({
    origin: eye,
    direction: [-(x / 200 - 1 + stable[8]) / 2, (1 - y / 100 + stable[9]) / 4, kind === 'back' ? 1 : -1],
  })
  pointerVisible = false
  gestures =
    kind === 'brightness'
      ? worldInput(driver, {
          onEvent(action, event) {
            if (action === 'apply' && event.kind === 'commit') changes.push(Number(event.value))
          },
        })
      : undefined
  const started = performance.now()
  const sample = depthAt(view, world.depth, p)
  const hit = hitPanel(frame, world, rayAt(Math.round(point.x), Math.round(point.y)))
  const fallback = {
    accepted: !!hit,
    waitMs: performance.now() - started,
    sampledBytes: sample ? Float32Array.BYTES_PER_ELEMENT : 0,
    texel: sample && [sample.x, sample.y],
    depth: sample && [sample.target, sample.scene],
    frame: driver.displayed!.frame,
  }
  return { ...info, point, fallback }
}
const accepted: number[] = []
function input(ev: PointerEvent) {
  if (!rayAt || !driver.displayed) return
  const ray = rayAt(ev.offsetX, ev.offsetY)
  if (gestures) {
    gestures.dispatch(
      ev.pointerId,
      ev.type === 'pointerdown' ? 'down' : 'up',
      driver.displayed,
      ray,
      pointerVisible,
    )
    return
  }
  if (ev.type === 'pointerdown') return
  const hit = driver.pick(ev.pointerId, driver.displayed, ray)
  if (hit?.confirm(pointerVisible, () => true)) {
    accepted.push(hit.point.x, hit.point.y)
    events++
    if (hit.confirm(pointerVisible, () => true)) throw Error('duplicate release')
  }
}
screen.addEventListener('pointerdown', input)
screen.addEventListener('pointerup', input)
async function bind(backend: Backend | 'canvas' | 'dom') {
  screen.width = 400
  screen.height = 200
  screen.style.display = backend === 'dom' ? 'none' : 'block'
  root.replaceChildren()
  const options = {
    onEvent() {
      events++
    },
  }
  const device =
    backend === 'webgl2' || backend === 'webgpu' ? await mountGPU(screen, backend, options) : undefined
  const host = device ?? (backend === 'canvas' ? mountCanvas(screen, options) : mountDOM(root, options))
  attached = host
  await host.update(controls)
  if (device) {
    const previous = device.surface
    const count = events
    const button = host.element.querySelector('button')!
    button.focus()
    button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    await device.recover(controls)
    button.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }))
    if (
      count !== events ||
      previous.displayed ||
      previous === device.surface ||
      device.surface.displayed?.generation !== 2
    )
      throw Error('GPU remount retained a pending action or a stale display')
  }
  return [...host.element.children]
    .filter((el) => el.hasAttribute('aria-label'))
    .map((el) => [
      el.getAttribute('role'),
      el.getAttribute('aria-label'),
      el.getAttribute('value'),
      el.matches(':disabled'),
      el.getAttribute('aria-disabled'),
      el instanceof HTMLMeterElement ? [el.min, el.max, el.value] : null,
    ])
}
async function unbind() {
  await attached?.dispose()
  attached = undefined
  return events
}
Object.assign(globalThis, {
  init,
  openGPU: open,
  reference,
  move,
  scaledMarker,
  markerInput: () => markerClicks.splice(0),
  panel,
  read: () => ({ events, accepted, changes, frame: driver.displayed?.frame }),
  setVisibility: (value: boolean) => {
    pointerVisible = value
  },
  closeGPU: async () => {
    const cost = driver.counters
    await driver.dispose()
    return cost
  },
  bind,
  unbind,
})
