import { Box3, Quaternion, Ray, Vector3 } from 'three'
import type { ArtifactMesh, ModelArtifact } from '../../../packages/engine/src/modeling'
import { lookAt, type Camera } from '../../../packages/rendering/src/host'
import { device, open } from '../verify-device'
import { loadEnvironment } from './environment'
import { replacement, requests } from './light-switch'
import { photoWorld, photoRenderer, photoDocument, type Stage } from './photography'
import { wingEditor } from './wing-editor'
import { buildCar, buildV4, changeWing } from './car'
import { camera, type Shot, type Studio } from './camera'
import { showroom, studio, documentFor } from './scene'
import { base, checked, edited, matrix, type State } from './parts'
import datum from '../../../docs/features/procedural-modeling/verification/v3/design/datum.json'

const ranges = [
  ['flare', '왼쪽 펜더', 0, 12, 1, 'mm'],
  ['mirror', '오른쪽 미러', -15, 15, 1, 'mm'],
  ['door', '운전석 문', 0, 65, 0.5, '°'],
  ['rightDoor', '조수석 문', 0, 65, 0.5, '°'],
  ['steer', '조향', -0.55, 0.55, 0.01, 'rad'],
  ['travel', '서스펜션', -30, 30, 1, 'mm'],
  ['roll', '바퀴 회전', 0, 2 * Math.PI, Math.PI / 180, '°'],
] as const

// The final event often carries exactly the last drag value. Its finer mesh still matters.
export function updateAssembly(
  car: ReturnType<typeof buildCar>,
  state: State,
  wasPreview: boolean,
  preview: boolean,
) {
  if (car.state.wideRim !== state.wideRim) return buildCar(state, car.kit)
  if (car.state.flare !== state.flare || wasPreview !== preview) return changeWing(car, state, preview)
  return car
}

export function parseSettings(value: unknown): State {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !Object.hasOwn(base, key))
  )
    throw Error('차량 설정 파일의 항목을 확인하세요.')
  return { ...checked(value as State) }
}

// A hit always uses the full mesh, camera and pose from the last submitted frame.
const bounds = new WeakMap<ArtifactMesh, Box3>()
export function pickPart(
  artifact: ModelArtifact,
  cam: Camera,
  aspect: number,
  x: number,
  y: number,
  through = false,
) {
  const tangent = Math.tan(cam.fov / 2)
  const direction = new Vector3((2 * x - 1) * tangent * aspect, (1 - 2 * y) * tangent, -1)
    .normalize()
    .applyQuaternion(new Quaternion(...cam.rotation))
  const world = new Ray(new Vector3(...cam.position), direction)
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    point = new Vector3()
  let selected: string | undefined,
    closest = Infinity
  for (const draw of artifact.instances) {
    if (through && ['glass', 'lens', 'dialGlass'].includes(draw.material ?? '')) continue
    const mesh = draw.mesh,
      m = matrix(draw.matrix)
    const local = world.clone().applyMatrix4(m.clone().invert())
    let box = bounds.get(mesh)
    if (!box) {
      box = new Box3().setFromArray(mesh.positions)
      bounds.set(mesh, box)
    }
    if (!local.intersectsBox(box)) continue
    const { indices, positions } = mesh
    for (let i = 0; i < indices.length; i += 3) {
      if (
        !local.intersectTriangle(
          a.fromArray(positions, indices[i] * 3),
          b.fromArray(positions, indices[i + 1] * 3),
          c.fromArray(positions, indices[i + 2] * 3),
          false,
          point,
        )
      )
        continue
      const d = point.applyMatrix4(m).distanceTo(world.origin)
      if (d >= cam.near && d < closest) {
        closest = d
        selected = draw.part
      }
    }
  }
  return selected
}

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const buttons = (selector: string) => Array.from(document.querySelectorAll<HTMLButtonElement>(selector))
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))
async function timed<T>(ms: number, job: () => Promise<T>) {
  let timeout: number | undefined
  try {
    return await Promise.race([
      job(),
      new Promise<never>((_, reject) => {
        timeout = window.setTimeout(() => reject(Error('응답 시간 초과')), ms)
      }),
    ])
  } finally {
    window.clearTimeout(timeout)
  }
}

async function launch() {
  const canvas = document.querySelector('canvas')!,
    status = get('status'),
    marker = get('marker'),
    selected = get('selected')
  const api = get<HTMLSelectElement>('api'),
    style = get<HTMLSelectElement>('style'),
    variant = get<HTMLSelectElement>('variant'),
    stage = get<HTMLSelectElement>('stage')
  const url = new URL(location.href)
  for (const field of [api, style, variant, stage]) {
    const stored = url.searchParams.get(field.id)
    if (Array.from(field.options).some((o) => o.value === stored)) field.value = stored!
    field.onchange = () => {
      url.searchParams.set(field.id, field.value)
      sessionStorage.setItem('Rally07', JSON.stringify({ state, shot }))
      location.replace(url.href)
    }
  }
  let light = style.value as Studio
  const level = stage.value as Stage
  const lighting = requests()
  stage.disabled = variant.value.endsWith('R0')
  const accumulate = !stage.disabled && level === 'photo'
  let remaining = 0,
    clock = 0
  let owner: ReturnType<typeof wingEditor> | undefined
  let token: Awaited<ReturnType<ReturnType<typeof wingEditor>['present']>> | undefined
  let state = { ...base },
    shot: Shot = 'Bfront'
  const prior = sessionStorage.getItem('Rally07')
  sessionStorage.removeItem('Rally07')
  if (prior) {
    const old = JSON.parse(prior)
    state = parseSettings(old.state)
    if (Object.hasOwn(datum.shots, old.shot)) shot = old.shot
  }
  let eye = new Vector3(),
    target = new Vector3(),
    custom = false
  function resetCamera() {
    const [, aim] = datum.shots[shot]
    if (typeof aim === 'number') throw Error('Invalid camera')
    eye.fromArray(camera(shot, light).position)
    target.fromArray(aim).multiplyScalar(0.001)
    custom = false
  }
  resetCamera()
  const size = (): [number, number] => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    const scale = Math.min(devicePixelRatio, 1920 / Math.max(w, h, 1))
    return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))]
  }
  function lens([w, h]: [number, number], lighting = light): Camera {
    const c = camera(shot, lighting)
    // Keep the horizontal framing on narrow monitors without stretching the canvas.
    const fov = 2 * Math.atan(Math.tan(c.fov / 2) * Math.max(1, ((16 / 9) * h) / w))
    return { ...c, position: eye.toArray(), rotation: lookAt(eye.toArray(), target.toArray()), fov }
  }
  let wingPreview = false,
    requestedPreview = false
  let dirty = true,
    running = false,
    stopped = false
  let drawn: { state: State; artifact: ModelArtifact; camera: Camera; aspect: number } | undefined
  let lifetimeEnd: () => void
  const lifetime = new Promise<void>((done) => {
    lifetimeEnd = done
  })
  function stop(reason?: unknown) {
    if (stopped) return
    stopped = true
    lighting.cancel()
    session.close()
    if (reason) {
      status.hidden = false
      status.textContent = '표시를 중단했습니다 · ' + String(reason)
    }
    lifetimeEnd()
  }
  // The local server holds the shared GPU lock for the lifetime of this session.
  const session = new EventSource('/session')
  window.addEventListener('pagehide', () => stop(), { once: true })
  await timed(
    5000,
    () =>
      new Promise<void>((resolve, reject) => {
        session.onmessage = () => resolve()
        session.onerror = () => {
          const e = Error('로컬 서버 연결 종료')
          stop(e)
          reject(e)
        }
      }),
  ).catch((error) => {
    session.close()
    throw error
  })
  const adapter = await timed(25000, () => open(api.value === 'webgpu' ? 'webgpu' : 'webgl2')).catch(
    (error) => {
      session.close()
      device?.dispose()
      throw error
    },
  )
  if (stopped) {
    device.dispose()
    return
  }
  if (!adapter || /software|swiftshader|llvmpipe/i.test(adapter)) {
    session.close()
    device.dispose()
    throw Error('하드웨어 가속을 확인하세요.')
  }
  void device.lost.then((reason) => stop(reason))
  const env = stage.disabled
    ? null
    : await timed(25000, () => loadEnvironment(light === 'outdoor' ? 'outdoor' : 'studio')).catch(
        (error) => {
          session.close()
          device.dispose()
          throw error
        },
      )
  let renderer = env ? photoRenderer(device, env) : showroom(device)
  const plain = studio()
  let photo = env && photoWorld(env, level)
  const make = (a: ModelArtifact, s: State, l: Studio) => (photo ? photo(car, a, s, l) : plain(a, s, l))
  status.textContent = '차체와 실내를 조립하고 있습니다'
  await new Promise<number>((resolve) => requestAnimationFrame(resolve))
  let car = variant.value.startsWith('M1') ? buildV4(state) : buildCar(state),
    artifact = car.artifact(state)
  let view = await timed(55000, () =>
    renderer.view({
      id: 'showroom',
      world: make(artifact, state, light),
      document: env ? photoDocument(light, env, level) : documentFor(light),
      camera: lens(size()),
      size: size(),
      jitter: accumulate,
      progress: ({ done, total }) => {
        status.textContent = '재질 준비 중 · ' + done + ' / ' + total
      },
    }),
  ).catch((e) => {
    session.close()
    renderer.dispose()
    device.dispose()
    throw e
  })

  let pending: { style: Studio; current: () => boolean } | undefined
  if (env)
    style.onchange = () => {
      const current = lighting.next()
      pending = { style: style.value as Studio, current }
      repaint()
    }
  async function applyLight(request: NonNullable<typeof pending>) {
    const { style: target, current } = request
    if (target === light) return
    const valid = () => !stopped && current()
    const notice = get('notice')
    notice.textContent = '조명을 준비하고 있습니다'
    try {
      const next = await timed(25000, () => loadEnvironment(target === 'outdoor' ? 'outdoor' : 'studio'))
      if (!valid()) return
      const nextPhoto = photoWorld(next, level)
      const world = nextPhoto(car, artifact, drawn?.state ?? car.state, target)
      const ready = await replacement(
        device,
        next,
        target,
        level,
        world,
        lens(size(), target),
        size(),
        valid,
        timed,
      )
      if (!ready) return
      if (!valid()) {
        ready.view.dispose()
        ready.renderer.dispose()
        return
      }
      const old = { view, renderer }
      view = ready.view
      renderer = ready.renderer
      photo = nextPhoto
      light = target
      old.view.dispose()
      old.renderer.dispose()
      url.searchParams.set('style', light)
      history.replaceState(null, '', url.href)
      notice.textContent = ''
    } catch (e) {
      if (!valid()) return
      style.value = light
      notice.textContent = '기존 조명을 유지합니다 · ' + String(e)
      if (String(e).includes('시간 초과')) throw e
    }
  }
  async function draw() {
    if (stopped || running || !dirty) return
    running = true
    dirty = false
    try {
      if (pending) {
        const request = pending
        pending = undefined
        await applyLight(request)
        if (stopped || pending) return
      }
      const cut = remaining === 0,
        snapshot = state,
        preview = requestedPreview,
        dim = size(),
        cam = lens(dim)
      await timed(15000, async () => {
        const update = drawn?.state !== snapshot
        if (update) {
          const next = updateAssembly(car, snapshot, wingPreview, preview)
          if (next.kit) {
            owner ??= wingEditor(next.kit.front, snapshot.flare)
            const { detail } = owner.edit(snapshot.flare)
            if (!preview && next !== car) {
              const wing = next.parts.findIndex((p) => p.id === 'LeftFrontFender')
              const approved = detail.instances.find((i) => i.part === 'left')!
              const part = next.parts[wing]
              next.parts[wing] = { ...part, mesh: { ...approved.mesh, id: part.mesh.id } }
            }
          }
          car = next
          wingPreview = preview
          artifact = car.artifact(snapshot)
        }
        await view.update({
          camera: cam,
          size: dim,
          ...(update && { world: make(artifact, snapshot, light) }),
        })
        if (stopped) return
        const submit = async () => {
          view.render({ time: clock++ / 60, delta: 1 / 60, cut })
          await device.idle()
          const report = view.inspect()
          if (!report.execution.submitted) throw Error('프레임 제출 실패')
          return report.frame
        }
        if (owner) {
          const full = preview ? changeWing(car, snapshot, false).artifact(snapshot) : artifact
          token = await owner.present(car, full, artifact, preview ? 'preview' : 'detail', 1, submit)
        } else await submit()
        if (accumulate && !preview && !dirty) {
          remaining = cut ? 31 : remaining - 1
          dirty = remaining > 0
        }
        drawn = { camera: cam, state: snapshot, artifact, aspect: dim[0] / dim[1] }
        status.hidden = true
      })
    } catch (error) {
      stop(error)
    } finally {
      running = false
      if (!stopped && dirty) requestAnimationFrame(draw)
    }
  }
  function repaint() {
    remaining = 0
    marker.hidden = true
    selected.textContent = requestedPreview ? '펜더 미리보기' : '부품을 클릭해 선택'
    dirty = true
    for (const b of buttons('[data-shot]'))
      b.setAttribute('aria-pressed', String(!custom && b.dataset.shot === shot))
    if (!running && !stopped) requestAnimationFrame(draw)
  }
  function zoom(delta: number) {
    const offset = eye.clone().sub(target)
    const d = clamp(offset.length() * Math.exp(delta), 0.06, 40)
    eye.copy(target).add(offset.setLength(d))
    custom = true
    repaint()
  }
  function move(dx: number, dy: number, pan: boolean) {
    const offset = eye.clone().sub(target)
    if (pan) {
      const camera = lens(size()),
        scale = (2 * Math.tan(camera.fov / 2) * offset.length()) / canvas.clientHeight
      const by = new Vector3(-dx, dy, 0)
        .applyQuaternion(new Quaternion(...camera.rotation))
        .multiplyScalar(scale)
      eye.add(by)
      target.add(by)
    } else {
      const yaw = Math.atan2(offset.x, offset.z) - dx * 0.007
      const pitch = clamp(Math.asin(offset.y / offset.length()) + dy * 0.007, -1.53, 1.53)
      eye.setFromSphericalCoords(offset.length(), Math.PI / 2 - pitch, yaw).add(target)
    }
    custom = true
    repaint()
  }
  const lit = get<HTMLInputElement>('lit'),
    rim = get<HTMLSelectElement>('wideRim')
  function sync() {
    lit.checked = state.lit
    rim.value = state.wideRim ? '17' : '16'
    get('color').textContent = state.red ? '적갈색' : '청록'
    for (const b of buttons('[data-paint]'))
      b.setAttribute('aria-pressed', String(state.red === (b.dataset.paint === 'red')))
    for (const b of buttons('[data-config]')) {
      const preset = b.dataset.config === 'edited' ? edited : base
      b.setAttribute(
        'aria-pressed',
        String(
          (Object.keys(base) as (keyof State)[]).every(
            (k) => k === 'revision' || preset[k] === state[k],
          ),
        ),
      )
    }
    for (const [name, , , , , unit] of ranges) {
      const n = state[name],
        angle = n < 0 || n > 2 * Math.PI ? ((n % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) : n
      get<HTMLInputElement>(name).value = String(name === 'roll' ? angle : n)
      get(name + 'Value').textContent =
        (name === 'roll' ? Math.round((angle * 180) / Math.PI) : Number(n.toFixed(2))) + ' ' + unit
    }
  }
  function change(update: Partial<State>, preview = false) {
    requestedPreview = preview
    state = checked({ ...state, ...update, revision: state.revision + 1 })
    get('notice').textContent = ''
    sync()
    repaint()
  }
  for (const [name, title, min, max, step] of ranges) {
    const label = document.createElement('label')
    label.className = 'range'
    label.innerHTML =
      '<span class="row">' + title + '<output id="' + name + 'Value" for="' + name + '"></output></span>'
    const input = document.createElement('input')
    Object.assign(input, { type: 'range', min, max, step, id: name })
    input.oninput = () => change({ [name]: input.valueAsNumber }, name === 'flare')
    if (name === 'flare') {
      input.onchange =
        input.onblur =
        input.onpointercancel =
          () => {
            if (requestedPreview) change({ flare: input.valueAsNumber })
          }
    }
    label.append(input)
    get(name === 'flare' || name === 'mirror' ? 'geometry' : 'pose').append(label)
  }
  for (const b of buttons('[data-config]'))
    b.onclick = () => change(b.dataset.config === 'edited' ? edited : base)
  for (const b of buttons('[data-paint]')) b.onclick = () => change({ red: b.dataset.paint === 'red' })
  rim.onchange = () => change({ wideRim: rim.value === '17' })
  lit.onchange = () => change({ lit: lit.checked })
  function bookmark(key: Shot) {
    shot = key
    resetCamera()
    if (shot === 'Dseat' && state.door < 65) change({ door: 65 })
    else repaint()
  }
  const shots = buttons('[data-shot]')
  for (const b of shots) b.onclick = () => bookmark(b.dataset.shot as Shot)
  get('reset').onclick = () => {
    bookmark('Bfront')
    change(base)
  }
  get('fit').onclick = () => {
    resetCamera()
    repaint()
  }
  get('plus').onclick = () => zoom(-0.16)
  get('minus').onclick = () => zoom(0.16)
  const file = get<HTMLInputElement>('file')
  get('load').onclick = () => file.click()
  file.onchange = async () => {
    const choice = file.files?.[0]
    file.value = ''
    if (!choice) return
    try {
      if (choice.size > 4096) throw Error('설정은 4 KB 이내의 JSON 파일이어야 합니다.')
      change(parseSettings(JSON.parse(await choice.text())))
    } catch (error) {
      get('notice').textContent = '설정을 읽을 수 없습니다 · ' + String(error)
    }
  }
  get('save').onclick = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }),
    )
    a.download = 'rally-07.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  let drag: { x: number; y: number; id: number; moved: boolean; pan: boolean } | undefined
  canvas.oncontextmenu = (e) => e.preventDefault()
  canvas.onpointerdown = (e) => {
    if (drag) return
    canvas.focus()
    canvas.setPointerCapture(e.pointerId)
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      moved: false,
      pan: e.button !== 0 || e.shiftKey,
    }
  }
  canvas.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.id) return
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    if (!drag.moved && Math.hypot(dx, dy) < 3) return
    drag.moved = true
    drag.x = e.clientX
    drag.y = e.clientY
    move(dx, dy, drag.pan)
  }
  canvas.onpointercancel = canvas.onlostpointercapture = () => {
    drag = undefined
  }
  canvas.onpointerup = (e) => {
    if (
      drag &&
      !drag.moved &&
      !drag.pan &&
      drawn &&
      !requestedPreview &&
      (!dirty || remaining > 0) &&
      drawn.state === state
    ) {
      const rect = canvas.getBoundingClientRect(),
        x = (e.clientX - rect.left) / rect.width,
        y = (e.clientY - rect.top) / rect.height
      const part = pickPart(drawn.artifact, drawn.camera, drawn.aspect, x, y, e.altKey)
      selected.textContent = part ?? '선택된 부품 없음'
      if (owner && token && part) {
        const cam = drawn.camera,
          tangent = Math.tan(cam.fov / 2)
        const direction = new Vector3((2 * x - 1) * tangent * drawn.aspect, (1 - 2 * y) * tangent, -1)
          .normalize()
          .applyQuaternion(new Quaternion(...cam.rotation))
        try {
          const instance = drawn.artifact.instances.find((i) => i.part === part)!.id
          const picked = owner.pick(token, {
            instance,
            revision: drawn.artifact.revision,
            origin: cam.position,
            direction: direction.toArray(),
          })
          if (picked.address)
            selected.textContent = [
              part,
              picked.address.patch,
              picked.address.parameter.map((v) => v.toFixed(3)).join(', '),
            ].join(' · ')
        } catch {
          selected.textContent = '선택이 모호합니다. 표면 안쪽을 다시 선택하세요.'
        }
      }
      marker.hidden = !part
      marker.style.left = x * 100 + '%'
      marker.style.top = y * 100 + '%'
    }
    drag = undefined
  }
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      zoom(clamp(e.deltaY * 0.001, -0.24, 0.24))
    },
    { passive: false },
  )
  canvas.onkeydown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const d = shots[Number(e.key) - 1]
    if (d) d.click()
    else if (e.key === 'ArrowLeft') move(-15, 0, e.shiftKey)
    else if (e.key === 'ArrowRight') move(15, 0, e.shiftKey)
    else if (e.key === 'ArrowUp') move(0, -15, e.shiftKey)
    else if (e.key === 'ArrowDown') move(0, 15, e.shiftKey)
    else if (e.key === '+' || e.key === '=') zoom(-0.15)
    else if (e.key === '-') zoom(0.15)
    else if (e.code === 'KeyF') get('fit').click()
    else if (e.code === 'KeyL') lit.click()
    else return
    e.preventDefault()
  }
  const observer = new ResizeObserver(repaint)
  observer.observe(canvas)
  sync()
  repaint()
  await lifetime
  observer.disconnect()
  owner?.dispose()
  view.dispose()
  renderer.dispose()
  device.dispose()
}
if (typeof document !== 'undefined') {
  void navigator.locks
    .request('everlight-rally-viewer', { ifAvailable: true }, async (lock) => {
      if (!lock) throw Error('다른 Rally 07 탭을 닫은 뒤 다시 여세요.')
      await launch()
    })
    .catch((error) => {
      get('status').hidden = false
      get('status').textContent = '차량을 열 수 없습니다 · ' + String(error)
    })
}
