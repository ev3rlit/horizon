import { rot, rng } from '../kit'
import type { Demo } from '../spec'
import { clamp, Setpiece } from './land'

const sheltered = (x: number, z: number) => x >= 1.5 && x <= 5.5 && Math.abs(z) < 2.5
const tiles = Array.from({ length: 15 * 9 }, (_, i) => ({ x: (i % 15) - 7, z: Math.floor(i / 15) - 4 }))
const sample = (x: number, z: number) =>
  Math.round(clamp(z, -4, 4)) * 15 + Math.round(clamp(x, -7, 7)) + 67
const generated = rng(914)
const stems = Array.from({ length: 142 }, () => ({
  x: generated() * 13 - 6.5,
  z: generated() * 8 - 4,
  h: 0.16 + 0.44 * generated(),
}))
const drops = Array.from({ length: 92 }, () => ({
  x: generated() * 7.8 - 3.9,
  z: generated() * 7.5 - 3.75,
  phase: generated(),
}))
const tick = 1 / 60
/** Precipitation, contacts and drag read this same grid even when decorations are culled. */
export function meadow() {
  const wet = tiles.map(({ x, z }) => (sheltered(x, z) ? 0 : clamp(1 - Math.abs(x + 2) / 4) * 0.53))
  const prints: { x: number; z: number; t: number }[] = []
  let x = -3.8,
    facing = 1,
    wind = 1,
    fall = true,
    snow = false,
    dense = true,
    clock = 0,
    acc = 0,
    target = 3.35,
    distance = 0,
    next = 0.27,
    step = 1,
    drift = 0
  const concentration = () => -1.7 + Math.sin(drift * 0.24) * 3.1
  function run(dt: number, action?: string, dir = 0) {
    if (action === '바람 반전') wind *= -1
    if (action === '비와 눈') snow = !snow
    if (action === '강수 전환') fall = !fall
    if (action === '밀도 전환') dense = !dense
    if (action === '왕복') target = target > 0 ? -4 : 3.35
    acc += dt
    while (acc + 1e-10 >= tick) {
      acc -= tick
      clock += tick
      drift += tick * wind * 1.2
      const c = concentration()
      for (let i = 0; i < tiles.length; i++) {
        const tile = tiles[i]
        const arriving = fall && !sheltered(tile.x, tile.z) && Math.abs(tile.x - c) < 4
        wet[i] = clamp(wet[i] + tick * (arriving ? 0.21 : -0.05))
      }
      const speed = 1.56 * (1 - wet[sample(x, 0)] * 0.37)
      const prev = x
      if (dir) {
        x = clamp(x + tick * dir * speed, -5.8, 4.9)
        target = x
      } else x += clamp(target - x, -speed * tick, speed * tick)
      if (prev !== x) facing = Math.sign(x - prev)
      distance += Math.abs(x - prev)
      if (distance >= next) {
        next += 0.46
        step *= -1
        if (wet[sample(x, 0)] > 0.07) prints.push({ x, z: step * 0.122, t: clock })
      }
      while (prints.length && clock - prints[0].t > 5) prints.shift()
    }
  }
  function precipitation() {
    if (!fall) return []
    const particles = []
    for (const d of drops.slice(0, dense ? 92 : 27)) {
      const y = 4.2 * (1 - ((clock * (snow ? 0.31 : 1.13) + d.phase) % 1))
      const x = d.x + concentration() - wind * y * (snow ? 0.31 : 0.17)
      if ((y < 2.98 && sheltered(x, d.z)) || Math.abs(x) > 7) continue
      particles.push({ x, y, z: d.z })
    }
    return particles
  }
  return {
    run,
    read: () => ({
      x,
      facing,
      wind,
      fall,
      snow,
      dense,
      clock,
      distance,
      wet,
      prints,
      center: concentration(),
      precipitation: precipitation(),
      speed: 1.56 * (1 - wet[sample(x, 0)] * 0.37),
      sheltered: sheltered(x, 0),
      moisture: wet[sample(x, 0)],
    }),
  }
}

export const rain: Demo = {
  id: 9,
  title: '소나기가 훑고 간 초지',
  subtitle: '소나기 속 길을 건너 처마 아래의 마른 땅을 찾으세요.',
  actions: ['바람 반전', '비와 눈', '왕복', '강수 전환', '밀도 전환'],
  hint: 'A·D로 왼쪽과 오른쪽을 걸을 수 있습니다. 젖은 길에서는 이동이 느려집니다.',
  create() {
    const field = meadow()
    const permanent = new Setpiece()
    permanent.ridge(11)
    permanent.box('lichen', 0, -0.65, 0, 32, 1.1, 28)
    const fixed = Object.freeze(permanent.items)
    return ({ action, dt, keys }) => {
      field.run(dt, action, Number(keys.has('KeyD')) - Number(keys.has('KeyA')))
      const s = field.read()
      const land = new Setpiece()
      land.items.push(...fixed)
      for (const [i, { x, z }] of tiles.entries()) {
        const cloud = s.fall && Math.abs(x - s.center) < 4
        const layer =
          s.wet[i] > 0.25
            ? s.snow
              ? 'ice'
              : 'wet'
            : s.wet[i] > 0.1 || cloud
              ? 'lichen'
              : z === 0
                ? 'sand'
                : 'sage'
        land.box(layer, x, -0.086, z, 1, 0.166, 1)
      }
      for (const { x, z, h } of stems.slice(0, s.dense ? 142 : 54)) {
        if (sheltered(x, z) || Math.abs(z) < 0.46) continue
        const roll = -s.wind * (0.34 + 0.23 * Math.cos(s.clock * 4 + x * 0.75 + z))
        land.put(
          'cone',
          h > 0.39 ? 'leaf' : 'forest',
          [x, h * 0.45, z],
          [0.081, h, 0.093],
          rot(0, 0, roll),
        )
        if (h > 0.53) land.put('sphere', 'gold', [x - 0.5 * h * Math.sin(roll), h * 0.91, z], 0.098)
      }
      for (const x of [1.71, 5.27])
        for (const z of [-2.16, 2.16]) {
          land.box('cedar', x, 1.24, z, 0.165, 2.5, 0.165)
          land.box('stone', x, 0.18, z, 0.32, 0.37, 0.32)
          land.line('plank', [x, 1.91, z], [x + (x < 3 ? 0.51 : -0.51), 2.47, z], 0.1)
        }
      for (const side of [-1, 1]) {
        land.box('bark', 3.5, 2.44, side * 2.16, 4.32, 0.21, 0.19)
        land.box('rust', 3.5, 2.82, side * 1.26, 4.26, 0.125, 2.69, rot(0, side * 0.28))
        for (let i = 0; i < 9; i++)
          land.box('cedar', 1.5 + 0.5 * i, 2.88, side * 1.26, 0.047, 0.08, 2.66, rot(0, side * 0.28))
      }
      land.box('plank', 3.5, 0.55, -1.68, 2.9, 0.13, 0.54)
      for (const x of [2.45, 4.52]) land.box('cedar', x, 0.245, -1.68, 0.16, 0.52, 0.51)
      land.box('brass', -5, 1.675, -1.4, 0.066, 3.35, 0.066)
      for (let i = 0; i < 6; i++)
        land.box(
          i % 2 ? 'cream' : 'red',
          -5 + s.wind * (i + 0.5) * 0.236,
          3 + 0.09 * Math.sin(s.clock * 4 + i * 0.81),
          -1.4,
          0.245,
          0.42 - i * 0.044,
          0.077,
        )
      for (const p of s.prints) land.put('cylinder', 'trail', [p.x, 0.011, p.z], [0.27, 0.016, 0.13])
      land.worker(
        s.x,
        0.03,
        0,
        'gold',
        Math.sin((s.distance / 0.46) * Math.PI),
        s.facing < 0 ? Math.PI : 0,
      )
      for (const { x, y, z } of s.precipitation) {
        if (s.snow) land.put('box', 'ice', [x, y, z], 0.056, rot(s.clock + y, x))
        else if (y < 0.185) land.put('cylinder', 'foam', [x, 0.021, z], [0.141, 0.013, 0.141])
        else land.line('foam', [x, y, z], [x - s.wind * 0.051, y + 0.26, z], 0.018)
      }
      const frame = land.scene(
        [3.6, 3.9, 11.3],
        [0, 1.11, 0],
        {
          강수: s.fall ? (s.snow ? '눈' : '비') : '없음',
          풍향: s.wind > 0 ? '동쪽 →' : '← 서쪽',
          젖음: Math.round(s.moisture * 100) + '%',
          발자국: s.prints.length,
          입자: s.precipitation.length,
        },
        s.sheltered
          ? '지붕 아래는 강수량이 0입니다. 왕복을 눌러 풀밭으로 돌아가세요.'
          : '바람에 따라 풀과 깃발, 빗줄기가 함께 움직입니다.',
        0.66,
      )
      return {
        ...frame,
        instanceGroups: [fixed, land.items.slice(fixed.length)],
        lux: s.fall ? 72000 : 96000,
      }
    }
  },
}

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
