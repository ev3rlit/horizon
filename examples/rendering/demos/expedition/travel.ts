import type { Input } from '../spec'
import { gate, move as traverse } from './collision'
import { clamp, land, yard, type Route, type Site } from './land'

export const fordActions = ['자동 주행', '표본 기록', '시점 전환', '경로 복귀', '흔적 전환'] as const
export const portActions = [
  '자동 왕복',
  '장갑판 교환',
  '비 전환',
  '표현 전환',
  '경량 전환',
  '뒤돌기',
] as const
export const sites = [
  { x: 0, s: 28 },
  { x: 0, s: 96 },
  { x: 0, s: 126 },
]
export const seal = { x: 0, s: yard }
export { gate }
export const Wheels = [
  [-0.97, 0.99],
  [0.97, 0.99],
  [-0.97, -0.99],
  [0.97, -0.99],
] as const
const { sin, cos, abs, max, min, atan2, hypot } = Math
const hz = 120
const dist = (a: Site, b: Site) => hypot(a.x - b.x, a.s - b.s)
const turn = (r: number) => atan2(sin(r), cos(r))
const approaching = (v: number, t: number, maxDelta: number) => v + clamp(t - v, -maxDelta, maxDelta)
type Trail = Site & { born: number; angle: number; water: boolean; y: number }
export type Vehicle = Site & { angle: number }
export function local(state: Vehicle, right: number, ahead: number) {
  return {
    x: state.x + cos(state.angle) * right + sin(state.angle) * ahead,
    s: state.s - sin(state.angle) * right + cos(state.angle) * ahead,
  }
}

export function simulate(route: Route) {
  const { floor } = land(route)
  const ford = route === 'ford'
  const state = {
    x: 0,
    s: 0,
    angle: 0,
    velocity: 0,
    odometer: 0,
    elapsed: 0,
    samples: 0,
    exchanged: false,
    autopilot: false,
    weather: false,
    stylize: false,
    lean: false,
    showTrail: true,
    camera: 0,
    wetness: 0,
    entries: 0,
    exit: 0,
    active: false,
    status: 'ready' as 'ready' | 'driving' | 'complete' | 'timeout',
    message: '',
    until: 0,
    tick: 0,
    tracks: [] as Trail[],
    contacts: [] as (Site & { y: number })[],
    depth: 0,
  }
  let carry = 0,
    wasPressed = false,
    request = false,
    lastTrack = 0,
    waiting = 0,
    rainPending = !ford
  const notify = (message: string) => {
    state.message = message
    state.until = state.tick + hz * 2
  }
  const wheelSites = () =>
    Wheels.map(([right, ahead]) => {
      const p = local(state, right, ahead)
      return { ...p, y: floor(p.x, p.s) }
    })
  state.contacts = wheelSites()
  const destination = () => (ford ? sites[state.samples] : state.exchanged ? { x: 0, s: 0 } : seal)
  const blocked = () => {
    if (ford && state.samples === 2) return '표본 두 개 확보 · 귀환 능선으로 이동하세요'
    if (!ford && state.exchanged) return '교환 완료 · 산길로 돌아가세요'
    if (dist(state, destination()) > (ford ? 4 : 2.8))
      return ford ? '주황색 깃발 4 m 안에서 멈추세요' : '창고 안 흰 봉인까지 다가가세요'
    if (abs(state.velocity) > 0.7) return ford ? 'Shift로 제동 후 채집하세요' : '멈춘 후 교환하세요'
  }
  const interaction = () =>
    state.status === 'driving' && !blocked() ? (ford ? fordActions : portActions)[1] : undefined
  function collect() {
    const reason = blocked()
    if (reason) return notify(reason)
    if (ford) {
      state.samples++
      notify(state.samples === 1 ? 'A · 이끼 표본 기록' : 'B · 현무암 표본 기록')
    } else {
      state.exchanged = true
      state.angle = Math.PI
      state.weather = false
      notify('봉인 27 · 새 장갑판으로 교환했습니다')
    }
  }
  function driver() {
    const goal = destination()
    const d = dist(state, goal)
    const direction = state.exchanged ? -1 : 1
    const guide =
      !ford && abs(state.s - gate) < 14
        ? { x: 4.55 * clamp((12 - abs(state.s - gate)) / 6), s: state.s + 4 * direction }
        : goal
    const angle = turn(atan2(guide.x - state.x, guide.s - state.s) - state.angle)
    const speed = min(ford ? 12 : 6, max(0, (d - 0.95) * 1.45), Math.sqrt(max(0, 12 * (d - 0.8))))
    return { turn: clamp(angle * 3, -1, 1), speed: speed * clamp(cos(angle)) }
  }
  function advance(keys: ReadonlySet<string>) {
    if (state.status === 'complete' || state.status === 'timeout') return
    const dt = 1 / hz
    state.tick++
    const pressed = (a: string, b: string) => Number(keys.has(a) || keys.has(b))
    const move = pressed('KeyW', 'ArrowUp') - pressed('KeyS', 'ArrowDown')
    const steer = pressed('KeyD', 'ArrowRight') - pressed('KeyA', 'ArrowLeft')
    const brake = pressed('ShiftLeft', 'ShiftRight')
    if (move || steer || brake) state.autopilot = false
    if (move || state.autopilot) state.active = true
    if (state.active) {
      state.status = 'driving'
      state.elapsed++
    }
    const bot = state.autopilot ? driver() : null
    state.angle = turn(state.angle + (bot?.turn ?? steer) * dt * (ford ? 1.35 : 2.35))
    const pace = ford ? 14 : state.weather ? 4.35 : 5.4
    const limit = pace / (1 + state.depth * 1.8)
    const aim = brake ? 0 : clamp(bot?.speed ?? move * pace, -limit * 0.58, limit)
    state.velocity = approaching(state.velocity, aim, dt * (brake ? 26 : ford ? (aim ? 8 : 10) : 22))
    if (state.velocity !== 0) {
      const moved = traverse(route, state, local(state, 0, state.velocity * dt))
      state.odometer += Math.sign(state.velocity) * dist(state, moved)
      state.x = moved.x
      state.s = moved.s
      if (moved.blocked) {
        if (abs(state.velocity) > 1)
          notify(ford ? '바위를 피해 후진하세요' : '수문 양옆의 나무다리로 우회하세요')
        state.velocity = 0
      }
    }
    if (rainPending && state.s >= 26) {
      state.weather = true
      rainPending = false
      notify('소나기 · 젖은 잔교에서는 걸음이 느려집니다')
    }
    if (ford) {
      const wet = state.depth > 0
      state.contacts = wheelSites()
      state.depth = max(0, ...state.contacts.map((p) => -p.y))
      if (!wet && state.depth > 0) state.entries++
      if (wet && state.depth === 0) state.exit++
      state.wetness = state.depth > 0 ? 1 : max(0, state.wetness - dt * 0.13)
      if (abs(state.odometer - lastTrack) > 0.65) {
        lastTrack = state.odometer
        for (const wheel of state.contacts.slice(2))
          state.tracks.push({ ...wheel, angle: state.angle, water: wheel.y < 0, born: state.tick })
      }
      while (state.tracks.length > 52 || state.tracks[0]?.born < state.tick - 5 * hz)
        state.tracks.shift()
    }
    if (state.tick % 2 === 0) {
      if (bot && dist(state, destination()) < 2.5 && abs(state.velocity) < 0.55) waiting++
      else waiting = 0
      if (request || waiting > 22) {
        collect()
        request = false
        waiting = 0
      }
      if ((ford ? state.samples === 2 : state.exchanged) && dist(state, destination()) < 2.1) {
        state.status = 'complete'
        if (!ford) Object.assign(state, { x: 0, s: 0, angle: 0 })
      } else if (ford && state.elapsed >= 120 * hz) state.status = 'timeout'
      if (state.status !== 'driving' && state.status !== 'ready') {
        state.velocity = 0
        state.autopilot = false
      }
    }
  }
  function step(input: Input) {
    const act = input.action
    const actions = ford ? fordActions : portActions
    if (act === actions[0] && (state.status === 'ready' || state.status === 'driving'))
      state.autopilot = !state.autopilot
    const held = input.keys.has('KeyE')
    if ((held && !wasPressed) || act === actions[1]) request = true
    wasPressed = held
    if (ford) {
      if (act === actions[2]) state.camera = (state.camera + 1) % 3
      if (act === actions[3] && state.status === 'driving') {
        const before = state.samples ? sites[state.samples - 1] : { x: 0, s: 0 }
        Object.assign(state, before, { angle: 0, velocity: 0, depth: 0, tracks: [] })
        state.contacts = wheelSites()
        notify('최근 기록 지점으로 복귀했습니다')
      }
      if (act === actions[4]) state.showTrail = !state.showTrail
    } else {
      if (act === actions[2]) {
        rainPending = false
        state.weather = !state.weather
      }
      if (act === actions[3]) state.stylize = !state.stylize
      if (act === actions[4]) state.lean = !state.lean
      if (act === actions[5]) state.angle = turn(state.angle + Math.PI)
    }
    carry += input.dt * hz
    while (carry >= 1 - 1e-8) {
      advance(input.keys)
      carry--
    }
    return state
  }
  return { state, step, destination, interaction }
}
export type Journey = ReturnType<typeof simulate>['state']
