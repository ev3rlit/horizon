/// <reference types="vite/client" />
/** One page for all rendering examples: it lists every `*.scene.ts` beside this folder, draws one
 * on either backend and shows where the time goes. The address keeps what is chosen:
 * `?scene=physical/night&backend=webgl2&show=shadow`. */
import {
  createRenderer,
  sceneHost,
  type CompileProgress,
  type Renderer,
  type RenderScene,
  type RenderView,
} from '@everlight/rendering/host'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { cameraOf, rigOf, step, type Ground, type Input, type Mode, type Rig } from './camera'

/** What a scene file may tell this page besides the scene. */
type SceneFile = Readonly<{
  default: RenderScene
  /** Lets a visitor walk on it. */
  ground?: Ground
  /** Distance from the camera to what it looks at, m. */
  distance?: number
}>
const files = Object.fromEntries(
  Object.entries(import.meta.glob<SceneFile>('../*/*.scene.ts')).map(([path, load]) => [
    path.replace(/^\.\.\/|\.scene\.ts$/g, ''),
    load,
  ]),
)

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const select = (id: string) => element<HTMLSelectElement>(id)
const [stage, cover, message, bar] = [
  element('stage'),
  element('cover'),
  element('message'),
  element<HTMLProgressElement>('progress'),
]
const address = new URL(location.href)
const choice = (name: string, fallback: string) => address.searchParams.get(name) ?? fallback
function remember(name: string, value: string | null) {
  if (value) address.searchParams.set(name, value)
  else address.searchParams.delete(name)
  history.replaceState(null, '', address)
}

/** Shows what is awaited: over the whole page before the first picture, in a corner after it. */
function wait(text: string | null, state?: CompileProgress) {
  cover.hidden = text === null
  message.textContent = text ?? ''
  bar.hidden = !state
  if (state) Object.assign(bar, { max: state.total, value: state.done })
}
function report(error: unknown) {
  console.error(error)
  wait(error instanceof Error ? error.message : String(error))
}

// ---------------------------------------------------------------- what is drawn

type Backend = 'webgpu' | 'webgl2'
type Shown = Readonly<{
  file: SceneFile
  backend: Backend
  canvas: HTMLCanvasElement
  renderer: Renderer
  view: RenderView
}>
let shown: Shown | null = null
let rig: Rig | null = null
/** Only the last thing that was asked for is opened. */
let opening = 0

/** Pixels that the stage covers on the screen. */
function sizeOf(): readonly [number, number] {
  const fixed = /^(\d+)x(\d+)$/.exec(choice('size', ''))
  if (fixed) return [Number(fixed[1]), Number(fixed[2])]
  const scale = Math.min(devicePixelRatio, 2)
  return [
    Math.max(1, Math.round(stage.clientWidth * scale)),
    Math.max(1, Math.round(stage.clientHeight * scale)),
  ]
}
const scaleOf = () => {
  const scale = Number(select('scale').value)
  return [Math.round(scale * 100), 100] as const
}

async function open(id: string, backend: Backend) {
  const mine = ++opening
  const fresh = () => mine === opening
  cover.classList.remove('over')
  wait('Loading the scene')
  shown?.renderer.dispose()
  shown?.renderer.device.dispose()
  shown = null
  const file = await files[id]()
  if (!fresh()) return
  wait('Starting the graphics device')
  // A canvas stays with the first API that it was used for.
  const canvas = document.createElement('canvas')
  stage.replaceChildren(canvas)
  const device = () =>
    backend === 'webgpu' ? createWebGPUDevice({ canvas }) : createWebGL2Device({ canvas })
  const renderer = createRenderer({
    device: await device(),
    modules: file.default.modules ?? [sceneHost()],
    recover: (reason) => {
      cover.classList.add('over')
      wait(`The device was lost and is replaced (${reason})`)
      return device()
    },
  })
  const drop = () => {
    renderer.dispose()
    renderer.device.dispose()
  }
  const { world, camera, document: plan } = file.default
  try {
    const view = await renderer.view({
      ...{ id: 'main', world, camera, document: plan, size: sizeOf(), scale: scaleOf() },
      progress: (state) => {
        if (fresh()) wait('Compiling shaders', state)
        if (state.done === state.total && shown) wait(null)
      },
    })
    if (!fresh()) return drop()
    rig ??= rigOf(camera, file.distance ?? 10, select('mode').value as Mode)
    view.render({ time: 0, delta: 0 })
    // WebGL 2 compiles the rest in its first frame.
    await renderer.device.idle()
    if (!fresh()) return drop()
    shown = { file, backend, canvas, renderer, view }
  } catch (error) {
    drop()
    throw error
  }
  listViews(shown.view)
  const wanted = choice('show', '')
  if (wanted && shown.view.plan.views.some(({ id }) => id === wanted)) await show(wanted)
  frames.length = 0
  cover.classList.add('over')
  wait(null)
}
async function show(id: string) {
  select('view').value = id
  remember('show', id)
  await shown?.view.show(id || null)
  wait(null)
}
function listViews(view: RenderView) {
  const list = select('view')
  list.replaceChildren(new Option('Picture', ''))
  for (const item of view.plan.views) {
    const option = new Option(item.id, item.id)
    option.title = item.description ?? ''
    list.add(option)
  }
}

// ---------------------------------------------------------------- input

const held = new Set<string>()
let turned: [number, number] = [0, 0]
let zoomed = 0
const axis = (plus: string, minus: string) => Number(held.has(plus)) - Number(held.has(minus))
function readInput(): Input {
  const input = {
    turn: turned,
    zoom: zoomed,
    move: [axis('KeyD', 'KeyA'), axis('KeyE', 'KeyQ'), axis('KeyW', 'KeyS')] as const,
    fast: held.has('ShiftLeft') || held.has('ShiftRight'),
  }
  turned = [0, 0]
  zoomed = 0
  return input
}
stage.addEventListener('pointerdown', (event) => stage.setPointerCapture(event.pointerId))
stage.addEventListener('pointermove', (event) => {
  if (!stage.hasPointerCapture(event.pointerId)) return
  const speed = 0.0035
  turned = [turned[0] - event.movementX * speed, turned[1] - event.movementY * speed]
})
stage.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault()
    zoomed += Math.sign(event.deltaY) * Math.min(Math.abs(event.deltaY), 100) * 0.0015
  },
  { passive: false },
)
stage.addEventListener('keydown', ({ code, metaKey, ctrlKey }) => {
  if (!metaKey && !ctrlKey) held.add(code)
})
addEventListener('keyup', ({ code }) => held.delete(code))
addEventListener('blur', () => held.clear())

// ---------------------------------------------------------------- frames and numbers

const frames: number[] = []
const quantile = (values: readonly number[], share: number) =>
  [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * share)]
let before = 0
let told = 0
let size: readonly [number, number] = [0, 0]
const freeze = choice('still', '') !== ''
function frame(now: number) {
  requestAnimationFrame(frame)
  const passed = now - before
  before = now
  if (!shown || !rig) return
  const delta = Math.min(passed / 1000, 0.1)
  rig = step(rig, readInput(), delta, shown.file.ground)
  const wanted = sizeOf()
  const { view, file } = shown
  try {
    void view
      .update({
        camera: freeze ? file.default.camera : cameraOf(rig, file.default.camera),
        ...(String(wanted) !== String(size) && { size: wanted }),
      })
      .catch(report)
    size = wanted
    view.render({ time: now / 1000, delta })
  } catch (error) {
    // While a lost device is replaced the last picture stays, and the next frame tries again.
    if (!(error instanceof Error && /deviceLost/.test(JSON.stringify(error)))) {
      shown = null
      report(error)
    }
    return
  }
  frames.push(passed)
  if (frames.length > 180) frames.shift()
  if (now - told > 500) {
    told = now
    tell(shown)
  }
}
function tell({ view, renderer }: Shown) {
  const { timing, renderSize, passes } = view.inspect()
  element('time').textContent =
    `${quantile(frames, 0.5).toFixed(1)} ms · ${quantile(frames, 0.95).toFixed(1)} ms`
  const gpu = timing?.gpu
  element('detail').textContent =
    `median · 95 % · GPU ${gpu == null ? 'not measured' : `${gpu.toFixed(1)} ms`} · ${renderSize.join(' × ')}`
  element('time').title = `Load of the last ${frames.length} frames on ${renderer.device.language}`
  if (!element<HTMLDetailsElement>('timings').open) return
  const slowest = passes
    .filter((item) => item.gpu !== null)
    .sort((a, b) => b.gpu! - a.gpu!)
    .slice(0, 24)
  element('passes').replaceChildren(
    ...slowest.map((item) => {
      const row = document.createElement('tr')
      for (const text of [item.pass, item.gpu!.toFixed(2)]) row.insertCell().textContent = text
      return row
    }),
  )
}

// ---------------------------------------------------------------- choices

const explain = () => {
  element('help').textContent =
    select('mode').value === 'orbit'
      ? 'Drag to turn, wheel to come closer, W A S D Q E to move the centre.'
      : 'Drag to look, W A S D to walk, Shift to run.'
}
for (const id of Object.keys(files)) select('scene').add(new Option(id, id))
select('scene').value = choice('scene', 'physical/wide')
if (!select('scene').value) select('scene').selectedIndex = 0
select('backend').value = choice('backend', 'gpu' in navigator ? 'webgpu' : 'webgl2')
select('mode').value = choice('camera', 'orbit')
select('scale').value = choice('scale', '1')
explain()
const reopen = () => open(select('scene').value, select('backend').value as Backend).catch(report)
select('scene').addEventListener('change', () => {
  remember('scene', select('scene').value)
  rig = null
  void reopen()
})
select('backend').addEventListener('change', () => {
  remember('backend', select('backend').value)
  void reopen()
})
select('mode').addEventListener('change', () => {
  const mode = select('mode').value as Mode
  remember('camera', mode)
  if (rig) rig = { ...rig, mode }
  explain()
  stage.focus()
})
select('view').addEventListener('change', () => void show(select('view').value).catch(report))
select('scale').addEventListener('change', () => {
  remember('scale', select('scale').value)
  void shown?.view.update({ scale: scaleOf() }).catch(report)
})
element('reset').addEventListener('click', () => {
  if (shown)
    rig = rigOf(shown.file.default.camera, shown.file.distance ?? 10, select('mode').value as Mode)
})
element('lose').addEventListener('click', () => {
  if (!shown) return
  if (shown.backend === 'webgl2')
    shown.canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext()
  else (shown.renderer.device as Awaited<ReturnType<typeof createWebGPUDevice>>).gpu.destroy()
})
requestAnimationFrame(frame)
void reopen()
