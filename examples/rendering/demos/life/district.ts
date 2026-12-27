import { rot } from '../kit'
import { pointerRay } from '../walk'
import type { Demo, Input } from '../spec'
import { Setpiece, clamp, smooth } from './land'
import { branch, nodes, market, rescue, type Choice, type Fault } from './decisions'

function crossing(land: Setpiece, z: number) {
  for (let j = -5; j <= 5; j++)
    land.box(j % 2 ? 'plank' : 'cedar', j * 0.415, -0.075, z, 0.4, 0.15, 1.45)
  for (const side of [-1, 1]) {
    for (const x of [-2, -1, 0, 1, 2]) land.box('bark', x, 0.1, z + side * 0.71, 0.09, 1.16, 0.09)
    land.box('rust', 0, 0.669, z + side * 0.71, 4.4, 0.066, 0.08)
  }
}

export const patrol: Demo = {
  id: 12,
  title: '닫힌 수문의 순찰대',
  subtitle: '수문 앞에서 길을 바꾸거나 동료의 장비로 문을 들어 올리세요.',
  actions: ['수문 닫기', '동료 호출', '열린 길', '시야 표시'],
  hint: '어떤 경로를 골라도 첫 갈림길부터 다시 비교할 수 있습니다.',
  create() {
    let mode: Choice = 'close',
      path = branch(mode),
      travel = 0,
      show = true
    return ({ action, dt, time }) => {
      if (action === '시야 표시') show = !show
      else if (action) {
        mode = action === '수문 닫기' ? 'close' : action === '열린 길' ? 'open' : 'lift'
        path = branch(mode)
        travel = 0
      }
      travel = Math.min(path.cost + 1, travel + dt * 1.65)
      const resolved = travel >= 3.5,
        gate =
          mode === 'open' ? 1 : mode === 'close' ? 1 - smooth(travel / 2) : smooth((travel - 3.5) / 1.4)
      const wait = mode === 'lift' ? 1 : 0
      const distance = Math.min(travel, Math.max(3.5, travel - wait))
      const land = new Setpiece()
      land.ridge()
      land.water(time, 2.3)
      for (const sign of [-1, 1]) {
        land.box('sage', sign * 14, -0.65, 0, 23.7, 1.3, 25)
        land.box('chalk', sign * 2, -0.4, 0, 0.42, 0.78, 24)
        land.box('sand', sign * 5.1, 0, 1.8, 6.4, 0.035, 1.49)
        land.box('sand', sign * 2.6, 0, -1, 1.42, 0.036, 6.45)
        for (let j = 0; j < 4; j++) land.tree(sign * (4 + j * 0.93), 0, -5.4 + j * 0.9, 2 + j * 0.65)
        for (let j = 0; j < 6; j++)
          land.put(
            'rock',
            j % 2 ? 'chalk' : 'stone',
            [sign * (3.6 + j * 0.7), 0, 3.9 + 0.4 * Math.sin(j)],
            0.6 + 0.3 * Math.sin(j),
          )
      }
      for (const z of [1.8, -3.5]) crossing(land, z)
      for (const z of [1, 2.6]) {
        land.box('granite', -0.65, 0.89, z, 0.47, 3.48, 0.47)
        land.box('gold', -0.65, 2.4, z, 0.53, 0.17, 0.53)
      }
      land.box('steel', -0.65, 2.86, 1.8, 0.75, 0.48, 2.49)
      land.box(gate > 0.95 ? 'go' : 'stop', -0.65, 2.86, 3.06, 0.43, 0.19, 0.051)
      for (let j = 0; j < 5; j++)
        land.box('rust', -0.65, gate * 1.84 + 0.09, j * 0.28 + 1.24, 0.16, 1.55, 0.24)
      land.box('brass', -0.65, gate * 1.84 + 0.86, 1.8, 0.24, 0.16, 1.47)
      let left = distance,
        x = -6,
        z = 1.8,
        yaw = 0,
        moving = true
      for (let i = 1; i < path.waypoints.length; i++) {
        const [u, v] = nodes[path.waypoints[i - 1]],
          [a, b] = nodes[path.waypoints[i]]
        const len = Math.hypot(a - u, b - v)
        if (moving) {
          x = u + (a - u) * clamp(left / len)
          z = v + (b - v) * clamp(left / len)
          yaw = Math.atan2(v - b, a - u)
          left -= len
          if (left <= 0) moving = false
        }
        if (show && (resolved || i === 1)) {
          for (let k = 0; k < len / 0.42; k++) {
            const t = (k * 0.42) / len
            land.put('cylinder', 'go', [u + (a - u) * t, 0.053, v + (b - v) * t], [0.11, 0.028, 0.11])
          }
        }
      }
      if (show) {
        for (const s of [-1, 1])
          land.line(
            'gold',
            [x, 0.08, z],
            [x + Math.cos(yaw + s * 0.32) * 1.9, 0.08, z - Math.sin(yaw + s * 0.32) * 1.9],
            0.033,
          )
      }
      land.worker(x, 0.046, z, 'gold', distance >= path.cost ? 0 : Math.sin(distance * 6), yaw)
      land.worker(-2.9, 0.02, 3.28, 'mint', 0, 0.5)
      land.crate(6.8, 0.48, 1.8, 0.96)
      return land.scene(
        [1, 10.4, 14.6],
        [0, 0.25, -0.54],
        {
          경로: resolved ? (mode === 'close' ? '뒤편 다리' : '정면 수문') : '첫 갈림길로 이동',
          이동: distance.toFixed(1) + ' m',
          '장비 잔량': resolved ? path.charges : 1,
          수문: gate > 0.95 ? '열림' : '닫힘',
        },
        distance >= path.cost
          ? '물자에 도착했습니다. 수문 상태를 바꿔 이동 거리를 비교하세요.'
          : !resolved
            ? '갈림길에서 수문 상태를 확인합니다.'
            : mode === 'close'
              ? '닫힌 통로를 제외하고 가장 짧은 길을 다시 찾았습니다.'
              : mode === 'lift'
                ? '장비 한 개를 소비해 수문을 열었습니다.'
                : '정면으로 통과할 수 있습니다.',
        0.665,
      )
    }
  },
}

/** Project a pointer through the front-facing sign with the same lens used for drawing. */
export function hitSign(pointer: NonNullable<Input['pointer']>, scale: number) {
  const { eye, direction } = pointerRay(pointer, { eye: [0, 1.85, 8], target: [0, 1.85, 0], fov: 0.62 })
  if (direction[2] >= 0 || eye[2] <= 0) return false
  const distance = -eye[2] / direction[2]
  return (
    Math.abs(eye[0] + direction[0] * distance) <= 0.75 * scale &&
    Math.abs(eye[1] + direction[1] * distance - 1.85) <= 0.52 * scale
  )
}
export const shop: Demo = {
  id: 14,
  title: '물자 상점과 공간 안내판',
  subtitle: '키보드와 안내판, 자동 주문으로 각각 물자 두 상자를 구입하세요.',
  actions: ['HUD 구매', '안내판 구매', '자동 주문', '재전송', '표지 가리기', '크게 보기'],
  hint: '주문 한 건은 8코인입니다. 중앙 표지를 클릭하거나 버튼을 눌러 보세요.',
  create() {
    const counter = market()
    let blocked = false,
      scale = 1
    return ({ action, pointer, time }) => {
      if (action === '표지 가리기') blocked = !blocked
      if (action === '크게 보기') scale = scale === 1 ? 1.32 : 1
      if (action === 'HUD 구매') counter.buy('HUD')
      else if (action === '자동 주문') counter.buy('자동')
      else if (action === '재전송') counter.retry()
      else if (action === '안내판 구매' || (pointer && hitSign(pointer, scale)))
        counter.buy('안내판', blocked)
      const state = counter.read()
      const l = new Setpiece()
      l.ridge(4)
      l.box('sand', 0, -0.4, 0, 35, 0.8, 29)
      for (let i = -7; i <= 7; i++)
        l.box(i % 2 ? 'plank' : 'cedar', i * 0.49, 0.033, -0.53, 0.481, 0.07, 5.8)
      for (const x of [-2.84, 2.84]) {
        l.box('cedar', x, 1.84, -0.55, 0.17, 3.7, 0.17)
        l.box('brass', x, 2.97, -0.55, 0.195, 0.25, 0.195)
        l.tree(x * 1.83, 0, -4, 5)
        l.put('cylinder', 'rust', [x * 1.35, 0.55, -1], [1.1, 1.1, 1.1])
        for (let j = 0; j < 5; j++)
          l.put(
            'cone',
            j % 2 ? 'sage' : 'pine',
            [x * 1.35 + (j - 2) * 0.16, 1.44, -1],
            [0.4, 1.36, 0.4],
            rot(0, 0, (j - 2) * 0.29),
          )
      }
      l.box('cedar', 0, 3.55, -0.55, 6.4, 0.19, 0.17)
      for (let i = -6; i <= 6; i++) {
        const m = i % 2 ? 'rust' : 'cream'
        l.box(m, i * 0.52, 3.68, -1.26, 0.523, 0.1, 3.25, rot(0, 0.18))
        l.box(m, i * 0.52, 3.23, 0.32, 0.523, 0.38, 0.085)
        l.put('cylinder', m, [i * 0.52, 3.05, 0.32], [0.516, 0.09, 0.51], rot(0, Math.PI / 2))
      }
      for (let i = 0; i < 10; i++) l.box('cedar', (i - 4.5) * 0.57, 0.62, -0.79, 0.55, 1.15, 0.84)
      l.box('plank', 0, 1.22, -0.79, 6, 0.14, 1.02)
      for (const x of [-0.52, 0.52]) l.line('brass', [x * scale, 3.46, 0], [x * scale, 2.15, 0], 0.036)
      l.box('brass', 0, 1.85, -0.08, 1.56 * scale, 1.09 * scale, 0.12)
      l.box('pine', 0, 1.85, 0, 1.5 * scale, 1.04 * scale, 0.093)
      for (const x of [-0.32, 0.32]) l.crate(x * scale, 1.85, 0.155, 0.4 * scale, 'gold')
      if (blocked) l.crate(0, 1.31, 1.58, 2.45)
      for (let j = 0; j < state.stock; j++)
        l.crate(-2.36 + (j % 3) * 0.49, 1.53 + 0.485 * Math.floor(j / 3), -0.62, 0.47)
      for (let j = 0; j < state.items; j++) l.crate(1.28 + j * 0.51, 0.31, 1.08, 0.48, 'mint')
      l.worker(1.65, 0.074, -1.82, 'teal', 0, -1.57 + 0.26 * Math.sin(time * 1.6), 1.43)
      for (let i = 0; i < 6; i++)
        l.put(
          'sphere',
          i % 2 ? 'red' : 'gold',
          [2.18 + 0.32 * (i % 2), 1.421, -0.57 - 0.24 * Math.floor(i / 2)],
          0.275,
        )
      return l.scene(
        [0, 1.85, 8],
        [0, 1.85, 0],
        {
          거래: state.channel,
          잔액: state.cash + ' 코인',
          인수: state.items,
          재고: state.stock,
          결제: state.orders + '회',
        },
        blocked ? '표지가 가려졌습니다. 안내판 구매를 시도해 보세요. ' + state.status : state.status,
        0.62,
      )
    }
  },
}

export const recovery: Demo = {
  id: 15,
  title: '두 구조대의 재접속',
  subtitle: '양쪽에서 같은 펌프를 수리하고 늦게 도착한 요청의 결과를 비교하세요.',
  actions: ['지연 수리', '패킷 손실', '재접속', '원거리 간략화'],
  hint: '왼쪽은 근거리, 오른쪽은 원거리 복제본입니다. 고정구와 녹색 등을 확인하세요.',
  create() {
    let mode: Fault = 'reconnect',
      session = rescue(mode),
      simple = true,
      clock = 0
    return ({ time, dt, action }) => {
      if (action === '원거리 간략화') simple = !simple
      else if (action) {
        mode = action === '지연 수리' ? 'delay' : action === '패킷 손실' ? 'loss' : 'reconnect'
        session.close()
        session = rescue(mode)
        clock = 0
      }
      clock += dt
      session.advance(dt)
      const s = session.read(),
        l = new Setpiece()
      l.ridge(23, true)
      l.water(time, 15, -0.6)
      for (const x of [-7.31, -4.24, 1.12, 5.4, 7.63]) {
        l.put(
          'rock',
          'ice',
          [x, -0.6, -3.66 + Math.cos(x + time * 0.37) * 0.21],
          [1.8, 0.31, 0.92],
          rot(x),
        )
      }
      for (const side of [-1, 1]) {
        const x = side * 3.24,
          state = side < 0 ? s.near : s.far
        const panel = state === undefined ? 'gold' : state ? 'go' : 'stop'
        l.box('granite', x, -0.52, 0, 6, 1, 5)
        l.box('chalk', x, -0.1, 0, 5.65, 0.18, 4.72)
        for (const z of [-2, 2])
          for (let i = -4; i <= 4; i++)
            l.box(i % 2 ? 'gold' : 'glass', x + i * 0.59, 0.006, z, 0.52, 0.028, 0.13, rot(0.38))
        l.put('cylinder', 'steel', [x, 0.3, 0], [2.9, 0.62, 2.9])
        l.put('cylinder', 'navy', [x, 0.65, 0], [2.35, 0.21, 2.35])
        l.put('cylinder', side < 0 ? 'teal' : 'rust', [x, 1.4, 0], [2, 1.32, 2])
        l.put('cylinder', 'steel', [x, 2.13, 0], [2.26, 0.2, 2.26])
        l.put('cylinder', panel, [x, 2.35, 0], [0.68, 0.24, 0.68])
        l.box('glass', x, 1.36, 1, 1.03, 0.82, 0.18)
        l.box(panel, x, 1.62, 1.12, 0.84, 0.09, 0.11)
        if (state) l.put('cylinder', 'brass', [x, 1.28, 1.13], [0.39, 0.29, 0.39], rot(0, Math.PI / 2))
        if (!simple || side < 0) {
          for (let j = 0; j < 10; j++)
            l.put(
              'cylinder',
              'brass',
              [x + 0.96 * Math.sin(j * 0.628), 2.27, 0.96 * Math.cos(j * 0.628)],
              0.127,
            )
          for (const k of [-1, 1]) {
            l.line('cedar', [x + k * 0.63, 1.48, 0.76], [x + k * 1.5, 1.48, 0.76], 0.26)
            l.line('cedar', [x + k * 1.5, 1.48, 0.76], [x + k * 1.5, -0.1, 0.76], 0.26)
          }
        }
        l.worker(
          x + side * (1.7 - 0.46 * smooth(clock)),
          0.02,
          1.48,
          side < 0 ? 'gold' : 'mint',
          Math.sin(Math.min(clock, 1) * 6),
          side > 0 ? 2.7 : 0.5,
        )
        for (let k = 0; k < (side < 0 ? s.parts : state === 1 ? 3 : 4); k++)
          l.crate(x - side * 1.82, 0.21 + 0.42 * (k >> 1), 0.18 + 0.42 * (k % 2), 0.397)
      }
      // A plate makes one replica's pending state visible independently of the console text.
      for (const side of [-1, 1]) {
        const state = side < 0 ? s.near : s.far
        for (let i = 0; i < 4; i++) {
          const lit = state === 1 ? i < 3 : i === Math.floor(clock * 5) % 4
          l.box(
            lit ? (state === 1 ? 'go' : 'gold') : 'glass',
            side * 3.24 + (i - 1.5) * 0.8,
            -0.232,
            2.52,
            0.62,
            0.13,
            0.075,
          )
        }
      }
      return l.scene(
        [0, 6.1, 11.9],
        [0, 1, 0],
        {
          통신: mode === 'delay' ? '지연' : mode === 'loss' ? '유실' : '재접속',
          수리: s.events + '회',
          '남은 부품': s.parts,
          전송: s.bytes + ' B',
          동기화: s.converged ? s.latency + ' ms' : '대기',
        },
        s.phase,
        0.7,
      )
    }
  },
}
