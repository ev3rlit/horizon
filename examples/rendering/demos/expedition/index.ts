import { obj, rot, rng } from '../kit'
import { aim, angles } from '../walk'
import type { Demo, Frame, Instance, Input, Vec3 } from '../spec'
import { land, type Route, clamp } from './land'
import { simulate, local, fordActions, portActions, type Journey } from './travel'
import { flags, rockAndPine, materials, rover, water, wake } from './art'
import { port, harborLife } from './port'
import { quay } from './quay'
import { fleet } from './bodywork'
import { geology } from './outcrops'
import { river, riverAndMist } from './waterline'

const { abs, cos, sin, max, hypot } = Math

function cameraFor(
  state: Journey,
  route: Route,
  time: number,
  orbit: number,
  drag: number,
  pitch: number,
): Pick<Frame, 'eye' | 'target' | 'fov'> {
  const { floor } = land(route)
  const y = floor(state.x, state.s)
  const angle = state.angle + orbit + drag
  if (route === 'ford') {
    const follow = state.camera === 0
    const side = state.camera === 1
    const offset = side ? 2.87 : follow ? 2.95 : 0
    const back = side ? 2.66 : follow ? 8.46 : 11
    // Drag rotates the sightline and boom together. Recorded J/L moves only
    // the boom, keeping the original target fixed ahead of the vehicle.
    const where = local({ ...state, angle }, offset, -back)
    const target = local({ ...state, angle: state.angle + drag }, 0, side ? 1.7 : follow ? 5.2 : 8)
    const elevation = (side ? 1.53 : follow ? 3.44 : 18) - pitch * back
    const eye: Vec3 = [where.x, max(0.42, floor(where.x, where.s) + 0.93, y + elevation), -where.s]
    const aim = side ? y + 1.03 : follow ? y + 1.21 : y
    return { eye, target: [target.x, aim, -target.s], fov: side ? 0.94 : 0.83 }
  }
  const bob = clamp(abs(state.velocity) / 5)
  const where = local({ ...state, angle }, 0, 5)
  const tilt = clamp((floor(where.x, where.s) - y) * 0.62, -2, 1.82)
  const eye: Vec3 = [state.x, y + 1.79 + 0.041 * bob * sin(time * 10), -state.s]
  const target: Vec3 = [where.x, y + 1.39 + tilt, -where.s]
  if (!pitch) return { eye, target, fov: 0.91 }
  const facing = angles(eye, target)
  return {
    eye,
    target: aim(eye, { ...facing, pitch: clamp(facing.pitch + pitch, -1.55, 1.55) }),
    fov: 0.91,
  }
}

function description(route: Route, state: Journey) {
  if (state.status === 'complete')
    return route === 'ford'
      ? '귀환 능선 도착 · 이끼와 현무암을 기록했습니다.'
      : '산길에 복귀했습니다. 새 장갑판을 보관합니다.'
  if (state.status === 'timeout')
    return (
      '시간 종료 · 표본 ' +
      state.samples +
      '/2 · 최종 좌표 ' +
      state.x.toFixed(1) +
      ' m, ' +
      state.s.toFixed(1) +
      ' m'
    )
  if (state.until > state.tick) return state.message
  if (route === 'port') {
    if (state.exchanged) return '새 장갑판을 가지고 산길로 돌아가세요.'
    if (state.s < 25) return '붉은 지붕의 창고를 찾아 내려가세요.'
    if (state.s < 44) return '수문이 닫혔습니다. 양쪽 길 중 하나를 고르세요.'
    if (state.s < 68) return '27번 창고 안쪽의 같은 번호를 찾으세요.'
    return '장갑판 앞에서 멈춘 뒤 E로 교환하세요.'
  }
  if (state.depth > 0.05) return '바퀴가 물에 잠겨 속도가 줄었습니다. 얕은 쪽으로 조향하세요.'
  return [
    '첫 깃발 옆에 정차하고 이끼를 채집하세요.',
    '모래톱을 건너 두 번째 깃발에서 현무암을 채집하세요.',
    '능선의 두 깃발 사이로 귀환하세요.',
  ][state.samples]
}
function make(route: Route) {
  const ford = route === 'ford'
  const sim = simulate(route)
  const terrain = land(route)
  const rocks = rockAndPine(route)
  const houses = ford ? { fixed: [], detail: [] } : port()
  const wharfs = ford ? { meshes: [], instances: [] } : quay()
  const meshes = [terrain.mesh, water(route), ...geology(route), ...fleet(ford), ...wharfs.meshes]
  const fixed = [
    obj('ground', terrain.mesh.id, 'soil', [0, 0, 0]),
    { ...obj('river', 'bay', 'sea', [0, 0, 0]), castShadow: false },
    ...rocks.fixed,
    ...houses.fixed,
  ]
  const details = [...rocks.detail, ...houses.detail, ...wharfs.instances]
  const complete = Object.freeze(fixed.concat(details))
  Object.freeze(fixed)
  const sets = [
    materials(false, false),
    materials(true, false),
    materials(false, true),
    materials(true, true),
  ]
  const rand = rng(170)
  const glints = Array.from({ length: 64 }, () => [rand() * 56 - 28, rand() * 30 + 47, rand()])
  let orbit = 0,
    drag = 0,
    pitch = 0
  return (input: Input): Frame => {
    const wasExchanged = sim.state.exchanged
    const wasComplete = sim.state.status === 'complete'
    const [yaw, tilt] = input.look ?? [0, 0]
    // Manual walking steers the body. A driver and an automatic passenger can
    // look around freely without changing the simulation's heading.
    drag += yaw
    if (!ford && !sim.state.autopilot && !wasComplete && drag) {
      sim.state.angle += drag
      drag = 0
    }
    pitch = clamp(pitch + tilt, -1.45, ford ? 0.48 : 1.45)
    const state = sim.step(input)
    const turn = Number(input.keys.has('KeyL')) - Number(input.keys.has('KeyJ'))
    orbit += turn * input.dt * 1.65
    const returned = !ford && !wasComplete && state.status === 'complete'
    if (input.keys.has('KeyK') || returned) orbit = drag = pitch = 0
    const distance = hypot(sim.destination().s - state.s, sim.destination().x - state.x)
    const goal = ford
      ? ['A 이끼', 'B 현무암', '귀환'][state.samples]
      : state.exchanged
        ? '산길'
        : '27번 창고'
    const base = state.lean ? fixed : complete
    const instances: Instance[] = []
    if (ford) instances.push(...flags(state, input.time), ...rover(state), ...wake(state))
    else instances.push(...harborLife(state, input.time))
    if (!state.lean)
      glints.forEach(([x, s, phase], i) => {
        const a = phase * 6 + input.time
        if (terrain.ground(x, s) > -0.1) return
        instances.push(
          obj(
            'crest' + i,
            'box',
            'foam',
            [x + sin(a) * 0.18, ford ? 0.012 : 0.072, -s],
            [0.41 + phase * 0.69, 0.01, 0.024 + 0.018 * cos(a)],
            rot(-0.09 + 0.13 * phase),
          ),
        )
      })
    const metrics: Frame['metrics'] = ford
      ? {
          목표: goal + ' · ' + distance.toFixed(0) + ' m',
          속도: (state.velocity * 3.6).toFixed(0) + ' km/h',
          수심: Math.round(state.depth * 100) + ' cm',
          입수: state.entries + '회',
          남은시간: Math.ceil(120 - state.elapsed / 120) + '초',
        }
      : {
          목표: goal + ' · ' + distance.toFixed(0) + ' m',
          소지품: state.exchanged ? '새 장갑판' : '젖은 장갑판',
          날씨: state.weather ? '비' : '맑음',
          표현: state.stylize ? '선명' : '자연',
          배치: base.length + instances.length + '개',
        }
    return {
      materials: ford ? river : riverAndMist,
      environment: { 'weather.wind': [12, 0, 3], 'weather.cloudCoverage': 0.43 },
      iso: ford ? 270 : 244,
      meshes,
      get instances() {
        return base.concat(instances)
      },
      instanceGroups: [base, instances],
      surfaces: sets[Number(state.weather) + 2 * Number(state.stylize)],
      ...cameraFor(state, route, input.time, orbit, drag, pitch),
      ...(!ford
        ? {
            lights: [
              {
                kind: 'point' as const,
                id: 'lamp',
                position: [0, 6, -71] as Vec3,
                range: 17,
                color: [1, 0.76, 0.54] as Vec3,
                candela: 28500,
                radius: 0.21,
              },
            ],
          }
        : {}),
      lux: state.weather ? 43000 : 103000,
      sun: state.weather ? [0.32, -0.88, -0.31] : ford ? [-0.68, -0.54, 0.28] : [-0.76, -0.6, -0.23],
      mode: { clouds: ford, ao: !state.lean, temporal: !state.lean },
      cut:
        returned ||
        wasExchanged !== state.exchanged ||
        input.action === '시점 전환' ||
        input.action === '뒤돌기' ||
        input.action === '경로 복귀',
      interaction: sim.interaction(),
      note: (state.autopilot ? '자동 · ' : '') + description(route, state),
      metrics,
    }
  }
}
export const expedition: Demo[] = [
  {
    id: 19,
    navigation: 'scene',
    title: '검은 모래 지형 주행',
    subtitle: '120초 안에 두 표본을 기록하고 반대편 능선에 도착하세요.',
    actions: fordActions,
    hint: 'WASD 운전 · Shift 제동 · E 채집 · J/L 둘러보기 · K 정면',
    create: () => make('ford'),
  },
  {
    id: 20,
    navigation: 'scene',
    title: '산 위에서 항구 창고 안까지',
    subtitle: '닫힌 수문을 돌아 붉은 지붕의 창고에서 장갑판을 교환한 뒤 출발지로 돌아오세요.',
    actions: portActions,
    hint: 'W/S 전후진 · A/D 방향 · E 교환 · J/L 둘러보기 · K 정면',
    create: () => make('port'),
  },
]
