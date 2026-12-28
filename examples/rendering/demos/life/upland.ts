import { rot } from '../kit'
import type { Demo } from '../spec'
import { clamp, Setpiece } from './land'

const boards = 13,
  spacing = 0.78,
  h = 1 / 120
/** Buoyant deck masses coupled by vertical springs. Motor stops before the disconnected joint. */
export function pontoon(heavy = false) {
  const y = Array(boards).fill(0) as number[],
    v = y.slice(),
    events: string[] = []
  let cart = -4.65,
    age = 0,
    acc = 0,
    hit = -1,
    tickIndex = 0,
    load = heavy ? 490 : 105
  function step(dt: number) {
    acc += dt
    while (acc + 1e-10 >= h) {
      acc -= h
      tickIndex++
      age = tickIndex * h
      if (hit < 0) cart = Math.min(5.22, cart + h * 1.24)
      const wheel = cart / spacing + 6
      for (let i = 0; i < boards; i++) {
        const pressure =
          load *
          9.81 *
          (0.5 * clamp(1 - Math.abs(i - wheel - 0.67)) + 0.5 * clamp(1 - Math.abs(i - wheel + 0.67)))
        const left = i ? y[i - 1] : 0,
          right = i < boards - 1 ? y[i + 1] : 0
        const force = (i === 6 && hit >= 0 ? 0 : right - y[i]) + (i === 7 && hit >= 0 ? 0 : left - y[i])
        const float = -(y[i] - 0.017 * Math.sin(i * 0.73 + age * 2.5)) * 6200
        v[i] += (h * (float + 2400 * force - 830 * v[i] - pressure)) / 120
      }
      for (let i = 0; i < boards; i++) y[i] += v[i] * h
      if (hit < 0 && Math.abs(y[6] - y[7]) > 0.105) {
        hit = age
        events.push('joint:' + tickIndex)
      }
      if (cart >= 5.22 && !events.length) events.push('arrive:' + tickIndex)
    }
  }
  return {
    step,
    read: () => ({ y, cart, age, hit, load, events, clear: hit < 0, strain: Math.abs(y[6] - y[7]) }),
  }
}
const heightAt = (y: number[], x: number) => {
  const k = clamp(x / spacing + 6, 0, 11.9999)
  return y[Math.floor(k)] * (1 - (k % 1)) + y[Math.floor(k) + 1] * (k % 1)
}
export const bridge: Demo = {
  id: 10,
  title: '하중을 받는 부교',
  subtitle: '짐을 더 실어 고정구가 풀리는 지점과 수레의 정지 위치를 비교하세요.',
  actions: ['과적 출발', '일반 출발', '파편 전환', '접합부 확대'],
  hint: '고정구의 두 판이 10.5cm 이상 벌어지면 파손됩니다. 파편 표시만 꺼도 같은 위치에서 멈춰야 합니다.',
  create() {
    let state = pontoon(),
      debris = true,
      close = false
    return ({ action, dt }) => {
      if (action === '과적 출발' || action === '일반 출발') state = pontoon(action === '과적 출발')
      if (action === '파편 전환') debris = !debris
      if (action === '접합부 확대') close = !close
      state.step(dt)
      const { y, cart, age, load, hit, clear, events } = state.read()
      const l = new Setpiece()
      l.ridge(98)
      l.water(age, 9, -0.49)
      for (const sign of [-1, 1]) {
        l.box('sage', sign * 8.65, -0.59, 0, 7.15, 1.15, 25)
        l.box('stone', sign * 5.36, -0.46, 0, 0.59, 0.86, 3.5)
        for (let i = 0; i < 9; i++)
          l.put(
            'rock',
            i % 2 ? 'granite' : 'stone',
            [sign * (5.17 + 0.17 * Math.sin(i)), -0.36, 2.01 + i * 0.53],
            [0.79, 0.71, 0.61],
            rot(i),
          )
        for (let i = 0; i < 4; i++) l.tree(sign * (6.65 + i), 0, -4 + i * 0.7, 2.2 + i * 0.68)
      }
      for (let i = 0; i < boards; i++) {
        const x = (i - 6) * spacing
        const incline = Math.atan((y[Math.min(12, i + 1)] - y[Math.max(0, i - 1)]) / (spacing * 2))
        l.box(i % 2 ? 'plank' : 'cedar', x, y[i] - 0.071, 0, 0.761, 0.14, 2.47, rot(0, 0, incline))
        l.put(
          'cylinder',
          i % 3 ? 'teal' : 'rust',
          [x, y[i] - 0.377, 0],
          [0.58, 2.9, 0.58],
          rot(0, Math.PI / 2),
        )
        for (const side of [-1, 1]) {
          l.box('steel', x, y[i] + 0.263, side * 1.07, 0.069, 0.7, 0.069)
          if (i === 12) continue
          const loose = i === 6 && !clear
          l.line(
            'cream',
            [x, y[i] + 0.58, side * 1.07],
            [
              x + (loose ? 0.29 : spacing),
              loose ? y[i] - 0.12 : y[i + 1] + 0.58,
              side * (loose ? 1.34 : 1.07),
            ],
            0.039,
          )
          l.box(
            i === 6 ? (loose ? 'stop' : 'gold') : 'brass',
            x + 0.33,
            y[i] - 0.08,
            side * 1.24,
            0.129,
            0.146,
            0.105,
          )
        }
      }
      const aft = heightAt(y, cart - 0.5226),
        front = heightAt(y, cart + 0.5226),
        mean = (aft + front) / 2,
        tilt = Math.atan((front - aft) / 1.0452)
      l.box('rust', cart, mean + 0.55, 0, 1.57, 0.23, 1.31, rot(0, 0, tilt))
      for (const dir of [-1, 1])
        for (const edge of [-1, 1]) {
          const wp: [number, number, number] = [
            cart + dir * 0.5226,
            (dir === 1 ? front : aft) + 0.284,
            edge * 0.676,
          ]
          l.put('cylinder', 'navy', wp, [0.568, 0.153, 0.568], rot(0, Math.PI / 2))
          l.put('cylinder', 'brass', wp, [0.31, 0.16, 0.31], rot(0, Math.PI / 2))
          l.box('glass', wp[0], wp[1], edge * 0.765, 0.263, 0.041, 0.03, rot(0, 0, -cart / 0.284))
        }
      l.crate(cart, mean + 1.083, 0, 0.86)
      if (load > 200) {
        l.crate(cart, mean + 1.935, 0, 0.84, 'gold')
        for (const k of [-1, 1]) l.box('red', cart + k * 0.495, mean + 1.521, 0, 0.071, 1.775, 0.61)
      }
      if (!clear && debris)
        for (let i = 0; i < 7; i++) {
          const t = age - hit
          l.put(
            'rock',
            i % 2 ? 'plank' : 'foam',
            [
              0.42 + Math.sin(i) * (0.34 + Math.min(1, t)),
              Math.max(-0.446 + 0.04 * Math.cos(i + t * 3), 0.07 + t * (1 + i * 0.33) - 4.9 * t * t),
              1.36 + i * 0.214 + ((0.32 * t) % 4),
            ],
            [0.163, 0.11, 0.22],
            rot(i + t * 0.54),
          )
        }
      return l.scene(
        close ? [1, 2.77, 5.2] : [3, 3.8, 12.7],
        close ? [0, 0.27, 0] : [0, 0.4, 0],
        {
          하중: load + ' kg',
          '최대 침하': (Math.max(0, -Math.min(...y)) * 100).toFixed(1) + ' cm',
          고정구: clear ? '연결' : '파손',
          파편: !clear && debris ? 7 : 0,
          '사건 틱': events[0]?.split(':')[1] ?? '대기',
        },
        !clear
          ? '연결이 풀려 수레가 정지했습니다. 물 위의 파편은 통행 판정과 독립적입니다.'
          : events.length
            ? '반대쪽으로 건넜습니다. 과적 상태로 출발해 보세요.'
            : '수레 양쪽 바퀴의 하중이 판자를 거쳐 물로 전달됩니다.',
        0.673,
      )
    }
  },
}
