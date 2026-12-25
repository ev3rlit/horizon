import { add, scale, sub, unit, type Vec } from '../../../packages/reference/src/math'
import type { Camera } from '../../../packages/reference/src/scene'
import { lens, type Payload } from './scene'
import { laySnow, trails, Steps, press, offset, type Step } from './snow'
import { renderer } from './renderer'
import { action, passage, strideMetres } from './walk'
import { winterGait } from '../../../works/polar-walk'

const el = (id: string) => document.getElementById(id)!
const canvas = document.querySelector('canvas')!
const amount = el('amount') as HTMLInputElement
const error = el('error') as HTMLInputElement
const buttons = [...document.querySelectorAll<HTMLButtonElement>('button[data-view]')]
const set = (id: string, value: string) => (el(id).textContent = value)
const choose = (id: string, on: boolean) => el(id).setAttribute('aria-pressed', String(on))
const number = (n: number) => n.toLocaleString('ko-KR')
const storage = (bytes: number) =>
  bytes >= 1048576
    ? (bytes / 1048576).toFixed(2) + ' MiB'
    : bytes >= 1024
      ? (bytes / 1024).toFixed(1) + ' KiB'
      : bytes + ' B'
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const message = (error: unknown) => {
  el('load').hidden = false
  set('load', String(error))
}
window.addEventListener('error', (e) => message(e.message))
canvas.addEventListener('webglcontextlost', () =>
  message('그래픽 연결이 끊겼습니다. 페이지를 새로 고쳐 주세요.'),
)
async function start() {
  // Release the inline copy as soon as the binary decoders can take over.
  const pack: Payload = JSON.parse(el('resources').textContent!)
  el('resources').remove()
  const fresh = laySnow(),
    snow = fresh.slice()
  let count = trails(snow).length
  const gpu = await renderer(canvas, pack, snow)
  const keyboard = new Steps(),
    pointer = new Steps()
  let view = 'main',
    camera: Camera = pack.cameras.main
  let drag: PointerEvent | undefined,
    painting = false
  let tolerance = error.valueAsNumber,
    depth = 1
  let reset = true,
    queued = false,
    revision = 0
  const held = new Map<string, number>()
  const lane = passage(pack.instances)
  const gait = winterGait()
  const pace = () => gait.speed(snow, offset(camera.eye[0], -camera.eye[2]), depth)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const pad = [...document.querySelectorAll<HTMLButtonElement>('[data-move]')]
  let last = 0,
    walking = false,
    metres = 0
  let down: { id: number; key: string } | undefined
  function invalidate(full = false) {
    reset ||= full
    if (!queued) requestAnimationFrame(frame)
    queued = true
  }
  function frame(now: number) {
    queued = false
    if (held.size) {
      walk(Math.min(0.24, Math.max(0, now - last) / 1000))
      last = now
      invalidate()
    }
    if (walking) {
      set('travel', metres.toFixed(1) + ' m')
      canvas.dataset.position = JSON.stringify(camera.eye)
      canvas.dataset.speed = String(pace())
    } else {
      delete canvas.dataset.position
      delete canvas.dataset.speed
    }
    const stats = gpu.draw(camera, depth, tolerance, reset)
    reset = false
    const { triangles, original, modules, fullModules, cache } = stats
    set('triangles', number(triangles) + ' 삼각형')
    set(
      'stat',
      original && original > triangles
        ? ((1 - triangles / original) * 100).toFixed(1) + '% 절감'
        : tolerance
          ? '자동'
          : '원본',
    )
    set('count', number(count) + '걸음')
    set('depth', Math.round(depth * 100) + '%')
    set('original', number(fullModules))
    set('modules', number(modules))
    set('calls', stats.groups + ' / ' + stats.calls)
    set('written', storage(stats.geometryBytes))
    set('memory', storage(cache.written) + ' / ' + storage(cache.allocated))
    set('atlas', storage(stats.mappedBytes))
    set('snowBytes', storage(stats.stepBytes))
    set('resolution', stats.width + ' × ' + stats.height)
    canvas.dataset.frame = String(++revision)
    canvas.dataset.stats = JSON.stringify(stats)
    el('load').hidden = true
  }
  function clear() {
    held.clear()
    down = undefined
    for (const btn of pad) delete btn.dataset.held
    drag = undefined
    pointer.reset()
    keyboard.reset()
    if (walking) keyboard.move(camera.eye[0], -camera.eye[2], () => {})
  }
  function showWalk(active: boolean) {
    walking = active
    el('controls').hidden = !active
    document.querySelector('figcaption')!.hidden = active
    choose('walk', active)
    set('walk-label', active ? '출발점으로' : '걸어보기')
    if (active) set('hint', '방향 버튼을 누르거나 길게 누르세요. 시선을 돌리려면 화면을 드래그하세요.')
  }
  function enterWalk(freshStart = false) {
    if (walking && !freshStart) return
    mode(false)
    if (!freshStart && view === 'main' && camera.eye[2] === 0) {
      const f = unit(sub(camera.target, camera.eye))
      const eye: Vec = [0, 1.68, -0.78]
      camera = { ...camera, eye, target: add(eye, f) }
    } else if (freshStart || !lane.open(camera.eye[0], -camera.eye[2])) {
      camera = { eye: [-1.75, 1.68, -7.85], target: [-1.81, 1.49, -8.85], fovY: 63 }
    } else {
      const f = unit(sub(camera.target, camera.eye))
      const eye: Vec = [camera.eye[0], 1.68, camera.eye[2]]
      camera = { eye, target: add(eye, f), fovY: clamp(camera.fovY, 53, 76) }
    }
    metres = 0
    // A hash navigation can reveal the controls before the next animation
    // frame. Never expose the previous walk's distance at the new origin.
    set('travel', '0.0 m')
    canvas.dataset.position = JSON.stringify(camera.eye)
    showWalk(true)
    if (location.hash !== '#walk') history.replaceState(null, '', '#walk')
    keyboard.move(camera.eye[0], -camera.eye[2], () => {})
    canvas.focus({ preventScroll: true })
    invalidate(true)
  }
  function select(key: string) {
    if (key === 'walk') {
      enterWalk(true)
      return
    }
    if (walking) mode(false)
    clear()
    view = Object.hasOwn(pack.cameras, key) ? key : 'main'
    camera = pack.cameras[view]
    for (const b of buttons) {
      const active = b.dataset.view === view
      if (active) set('view', b.innerText)
      b.setAttribute('aria-pressed', String(active))
    }
    if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view)
    invalidate(true)
  }
  function mode(stamp: boolean) {
    if (walking) {
      showWalk(false)
      history.replaceState(null, '', '#' + view)
    }
    painting = stamp
    clear()
    choose('step', stamp)
    choose('look', !stamp)
    canvas.classList.toggle('stamp', stamp)
    set(
      'hint',
      stamp
        ? '눈길을 누르거나 드래그하면 보폭에 맞춰 눈이 눌립니다.'
        : '드래그로 시선을 바꾸고 휠로 확대할 수 있습니다.',
    )
  }
  function quality(auto: boolean) {
    tolerance = auto ? error.valueAsNumber : 0
    choose('auto', auto)
    choose('full', !auto)
    invalidate(true)
  }
  function deposit(step: Step) {
    const load = gait.imprint(depth)
    if (!load) return
    const box = press(snow, step, load)
    if (box) {
      count++
      gpu.slab(box)
      invalidate()
    }
  }
  function restore(paths: boolean) {
    clear()
    snow.set(fresh)
    count = paths ? trails(snow).length : 0
    if (!depth) {
      depth = 1
      amount.value = '100'
    }
    gpu.slab()
    invalidate()
  }
  function foot(e: PointerEvent) {
    if (depth === 0) return
    const rect = canvas.getBoundingClientRect()
    const s = (e.clientX - rect.left) / rect.width,
      t = (e.clientY - rect.top) / rect.height
    const ray = lens(camera, canvas.width, canvas.height).ray(s, t)
    if (ray[1] >= -0.001 || !gpu.hitsDeck(s, t)) {
      pointer.reset()
      return
    }
    // Use the same front-to-back bracket as the fragment shader. A pick
    // on the rail, toolbox or drum is rejected by the coverage buffer.
    let x = 0,
      d = 0
    for (let i = 0; i <= 20; i++) {
      const h = 0.241 * depth * (1 - i / 20)
      const p = add(camera.eye, scale(ray, (h - camera.eye[1]) / ray[1]))
      x = p[0]
      d = -p[2]
      const k = offset(x, d)
      if (k >= 0 && snow[k] * 0.001 * depth >= h) break
    }
    pointer.move(x, d, deposit)
  }
  function walk(dt: number) {
    const f = unit(sub(camera.target, camera.eye))
    const up = Number(held.has('w')) - Number(held.has('s'))
    const side = Number(held.has('d')) - Number(held.has('a'))
    if (!dt || (!up && !side)) return
    const forward = unit([f[0], 0, f[2]]),
      right: Vec = [-forward[2], 0, forward[0]]
    const v = unit(add(scale(forward, up), scale(right, side)))
    const speed = pace()
    const motion = lane.trace(camera.eye[0], -camera.eye[2], v[0] * dt * speed, -v[2] * dt * speed)
    if (!motion.ok) return message(motion.error.code)
    const { position, distance, legs } = motion.value
    if (distance < 1e-8) return
    metres += distance
    for (const { to } of legs) keyboard.move(to.x, to.z, deposit)
    const { x, z: d } = position
    const bob = reduced.matches ? 0 : gait.bob() * Math.sin((2 * Math.PI * metres) / strideMetres)
    const target = 1.63 + 0.001 * depth * snow[offset(x, d)] + bob
    const eye: Vec = [x, camera.eye[1] + (target - camera.eye[1]) * (1 - Math.exp(-dt * 18)), -d]
    camera = { ...camera, eye, target: add(eye, f) }
  }
  function fullscreen() {
    const stage = document.querySelector('figure')!
    if (document.fullscreenElement) void document.exitFullscreen()
    else if (stage.requestFullscreen) void stage.requestFullscreen()
  }
  el('walk').onclick = () => enterWalk(true)
  el('exit').onclick = () => select(view)
  el('turn').onclick = () => {
    const f = unit(sub(camera.target, camera.eye)),
      dir = unit([-f[0], 0, -f[2]])
    // A slight downward pitch reveals the impressions left behind.
    camera = { ...camera, target: add(camera.eye, add(dir, [0, -0.58, 0])) }
    invalidate(true)
  }
  function startMove(key: string) {
    if (!walking) enterWalk()
    if (!held.size) last = performance.now()
    if (!held.has(key)) held.set(key, metres)
    invalidate()
  }
  function release(key: string, complete = true) {
    const start = held.get(key)
    if (start === undefined) return
    // A rotation and several substeps can round a short tap a few ulps
    // short of the next contact. Finish just beyond the stride boundary.
    const remaining = strideMetres + 1e-10 - (metres - start)
    if (complete && held.size === 1 && remaining > 0) walk(remaining / pace())
    held.delete(key)
    invalidate()
  }
  // A short tap advances one stride. A held pointer keeps walking, even
  // when a second finger turns the camera at the same time.
  for (const button of pad) {
    const key = button.dataset.move!
    button.onpointerdown = (e) => {
      if (e.button !== 0 || down) return
      e.preventDefault()
      button.setPointerCapture(e.pointerId)
      down = { id: e.pointerId, key }
      button.dataset.held = ''
      startMove(key)
    }
    button.onpointerup =
      button.onpointercancel =
      button.onlostpointercapture =
        (e) => {
          if (!down || down.id !== e.pointerId || down.key !== key) return
          release(key, e.type === 'pointerup')
          down = undefined
          delete button.dataset.held
          invalidate()
        }
    button.onclick = (e) => {
      if (e.detail !== 0 || down) return
      startMove(key)
      release(key)
    }
  }
  for (const b of buttons) b.onclick = () => select(b.dataset.view!)
  el('fresh').onclick = () => restore(false)
  el('restore').onclick = () => restore(true)
  el('look').onclick = () => mode(false)
  el('step').onclick = () => {
    mode(true)
    if (!depth) {
      depth = 1
      amount.value = '100'
      invalidate()
    }
    if (!['main', 'service', 'snow'].includes(view)) select('snow')
  }
  el('auto').onclick = () => quality(true)
  el('full').onclick = () => quality(false)
  error.oninput = () => {
    set('pixels', error.valueAsNumber.toFixed(2) + ' px')
    quality(true)
  }
  amount.oninput = () => {
    depth = amount.valueAsNumber / 100
    invalidate()
  }
  canvas.onpointerdown = (e) => {
    if (e.button !== 0 || drag) return
    canvas.setPointerCapture(e.pointerId)
    canvas.focus({ preventScroll: true })
    drag = e
    pointer.reset()
    if (painting) foot(e)
  }
  canvas.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return
    if (painting) foot(e)
    else {
      const f = unit(sub(camera.target, camera.eye))
      const rate = ((walking ? -1 : 1) * (camera.fovY * Math.PI)) / 180 / canvas.clientHeight
      const yaw = Math.atan2(f[0], -f[2]) - (e.clientX - drag.clientX) * rate
      const pitch = clamp(Math.asin(f[1]) + (e.clientY - drag.clientY) * rate, -1.535, 1.535)
      const dir: Vec = [
        Math.sin(yaw) * Math.cos(pitch),
        Math.sin(pitch),
        -Math.cos(yaw) * Math.cos(pitch),
      ]
      camera = { ...camera, target: add(camera.eye, dir) }
      invalidate()
    }
    drag = e
  }
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      (e) => {
        if (drag?.pointerId === e.pointerId) drag = undefined
      }
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.metaKey) return
      e.preventDefault()
      camera = { ...camera, fovY: clamp(camera.fovY * Math.exp(e.deltaY * 0.0014), 13, 96) }
      invalidate()
    },
    { passive: false },
  )
  window.addEventListener('keydown', (e) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return
    const k = action(e.code, e.key)
    if (k === 'r' || (k === 'escape' && walking)) select(view)
    if (k === 'f' && !e.repeat) fullscreen()
    if (e.code.startsWith('Arrow') && e.target instanceof HTMLInputElement) return
    if (['w', 'a', 's', 'd'].includes(k)) {
      e.preventDefault()
      startMove(k)
    }
  })
  window.addEventListener('keyup', (e) => release(action(e.code, e.key)))
  window.addEventListener('hashchange', () => select(location.hash.slice(1)))
  window.addEventListener('blur', clear)
  select(location.hash.slice(1))
}
start().catch(message)
