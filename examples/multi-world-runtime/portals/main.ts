import * as runtime from 'everlight-engine/runtime'
import * as world from 'everlight-engine/world'
import * as random from 'everlight-engine/random'
import * as event from 'everlight-engine/event'
import { parse } from 'yaml'
import { controls } from './controls'
import { rendererFor } from './render'
import { opposite, realmIds, spawn, walk, type Realm } from './travel'

const names = { orchard: '해오름 과수원', lagoon: '별빛 석호' }
const element = (id: string) => document.getElementById(id)!
const canvas = element('view') as HTMLCanvasElement
const loading = element('loading')
const pass = element('pass') as HTMLButtonElement
const detail = element('detail')
const info = element('info')
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')
function label(node: HTMLElement, value: string) {
  if (node.textContent !== value) node.textContent = value
}
function fail(error: unknown) {
  console.error(error)
  loading.hidden = false
  loading.textContent = '포탈을 열 수 없습니다. WebGL 2를 지원하는 브라우저에서 다시 시도해 주세요.'
}
async function open() {
  const response = await fetch('./portals.yaml')
  if (!response.ok) throw new Error('Portal project unavailable')
  const project = runtime.from(
    parse(await response.text()),
    world.instance('orchard', 'orchard', random.seed(231), world.running()),
    world.instance('lagoon', 'lagoon', random.seed(396), world.running()),
  )
  const session = runtime.run(project)
  const live = runtime.host(session)
  const render = rendererFor(canvas)
  const frames = await Promise.all(
    realmIds.map(async (id) => {
      const h = runtime.query(session, world.inspect(world.ref(id))).handle
      return live.openView(
        h,
        { id: 'landscape', camera: 'traveller', target: 'texture', assets: [] },
        () => ({
          draw(state) {
            render.animate(id, state.time, state.values['Gate.beat'])
            const time = element(id)
            label(time, state.time.toFixed(2) + ' s · ' + state.values['Gate.visits'] + '회 방문')
            time.dataset.steps = String(state.steps)
          },
          dispose() {},
        }),
      )
    }),
  )
  let p = spawn(),
    last = performance.now(),
    frame = 0,
    phase = 0,
    bob = 0,
    toastUntil = 0
  let guide: { from: Realm; side: number; aligned: boolean } | undefined
  const toast = element('toast')
  function cancel() {
    guide = undefined
    pass.disabled = false
  }
  function turn() {
    cancel()
    p.yaw += Math.PI
    p.pitch = 0.1
    canvas.focus()
  }
  function reset() {
    cancel()
    p = spawn(p.realm)
    toast.textContent = ''
    input.clear()
    canvas.focus()
  }
  const input = controls(canvas, element('stick'), turn, reset)
  info.onclick = () => {
    detail.hidden = !detail.hidden
    info.setAttribute('aria-expanded', String(!detail.hidden))
  }
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') {
      cancel()
      if (!detail.hidden) info.click()
      canvas.focus()
    }
  })
  element('reset').onclick = reset
  element('turn').onclick = turn
  pass.onclick = () => {
    input.clear()
    guide = { from: p.realm, side: Math.sign(p.z), aligned: Math.abs(p.x) < 1.8 || Math.abs(p.z) > 1.2 }
    pass.disabled = true
    canvas.focus()
  }
  function update(dt: number, now: number) {
    const { turn, tilt, right, forward } = input.read(dt)
    if (turn || tilt || right || forward) cancel()
    p.yaw += turn
    p.pitch = Math.max(-1.27, Math.min(1.27, p.pitch + tilt))
    let dx = right,
      dz = forward
    if (guide) {
      // Follow ordinary walking and collision rules. Clear the jamb before
      // steering towards the centre from outside the arch.
      const { side, from } = guide
      const arrived = p.realm !== from
      const x = guide.aligned ? -p.x : 0
      const z = side * (arrived ? 6.2 : guide.aligned ? Math.min(Math.abs(p.z), 1.5) : 1.5) - p.z
      const distance = Math.hypot(x, z)
      if (distance < 0.03) {
        if (arrived) cancel()
        else if (!guide.aligned) guide.aligned = true
        else {
          p.yaw = side > 0 ? 0 : Math.PI
          dz = dt * 3.65
        }
      } else {
        const heading = Math.atan2(x, -z)
        const diff = heading - p.yaw
        p.yaw += Math.atan2(Math.sin(diff), Math.cos(diff)) * Math.min(1, dt * 10)
        const scale = Math.min(1, (dt * 3.65) / distance)
        dx = (x * Math.cos(p.yaw) + z * Math.sin(p.yaw)) * scale
        dz = (x * Math.sin(p.yaw) - z * Math.cos(p.yaw)) * scale
      }
      p.pitch += (0.09 - p.pitch) * Math.min(1, dt * 6)
    }
    const next = walk(p, dx, dz)
    if (p.realm !== next.realm) {
      runtime.execute(session, event.post(world.ref(p.realm), 'depart'))
      toast.textContent = names[next.realm] + ' 도착'
      toastUntil = now + 1700
    }
    p = next
    if (now >= toastUntil && toast.textContent) toast.textContent = ''
    if (!reduceMotion.matches) {
      const length = Math.hypot(dx, dz)
      phase += length * 3
      bob += ((length ? 0.031 * Math.sin(phase) : 0) - bob) * Math.min(1, dt * 15)
    }
    const errors = runtime.execute(session, runtime.advance(dt))
    if (errors.length) throw new Error(errors[0].code)
    for (const view of frames) live.render(view)
    render.draw(p, bob)
    if (canvas.dataset.realm !== p.realm) canvas.dataset.realm = p.realm
    label(element('name'), names[p.realm])
    label(element('destination'), guide ? '통과 중…' : names[opposite(p.realm)] + '로 걷기')
    label(element('distance'), Math.hypot(p.x, p.z).toFixed(1) + ' m')
    label(element('position'), p.x.toFixed(2) + ' · ' + p.z.toFixed(2) + ' m')
  }
  function animate(now: number) {
    try {
      update(Math.min(0.12, Math.max(0, (now - last) / 1000)), now)
      last = now
      frame = requestAnimationFrame(animate)
    } catch (error) {
      fail(error)
    }
  }
  function start() {
    cancelAnimationFrame(frame)
    last = performance.now()
    render.resize()
    loading.hidden = true
    frame = requestAnimationFrame(animate)
  }
  window.addEventListener('resize', render.resize)
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    cancelAnimationFrame(frame)
    input.clear()
    loading.textContent = '화면을 복구하는 중…'
    loading.hidden = false
  })
  canvas.addEventListener('webglcontextrestored', start)
  document.addEventListener('visibilitychange', () => {
    last = performance.now()
  })
  window.addEventListener('pagehide', (e) => {
    cancelAnimationFrame(frame)
    if (e.persisted) return
    input.close()
    runtime.close(session)
    render.close()
  })
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) start()
  })
  start()
}
open().catch(fail)
