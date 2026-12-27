import * as T from 'three'
import { box, cyl, mount, palette } from './arm-kit'
import { createStride, type AnimalInput } from './creature-motion'
import { createSkin } from './creature-surface'
import type { Control, Device, Overlays, Station } from './types'
export type { AnimalInput } from './creature-motion'

const hidden = { bones: false, contacts: false, surface: false }
const point = (p: readonly number[]) => p.map((n) => (100 * n).toFixed(0)).join(' · ') + ' cm'
const digits = (n: number) => n.toFixed(1)
export function createAnimal() {
  const rig = createStride(),
    skin = createSkin()
  let s = rig.update({}, 0)
  function update(input: AnimalInput, dt: number, show: Overlays = hidden) {
    s = rig.update(input, dt)
    skin.draw(s, show, input.muscle ?? 1, input.wind ?? 0)
    return s
  }
  update({}, 0)
  const candidate = () =>
    !s.support
      ? '보조판 제거'
      : s.available
        ? '거리 여유 ' + digits(s.margin * 100) + ' cm'
        : '도달 거리 ' + digits(-100 * s.margin) + ' cm 초과'
  const state = () =>
    s.stopping
      ? '정지 착지'
      : s.walking
        ? '보행 중'
        : s.progress < 1
          ? s.progress < 0.19
            ? '체중 이동'
            : '발 옮김'
          : s.destination === 'slider'
            ? s.plates
              ? '앞판 고정'
              : '지지'
            : s.destination === 'back'
              ? '후퇴'
              : '보조판 지지'
  return {
    root: skin.root,
    back: skin.back,
    tip: skin.tip,
    update,
    reset() {
      rig.reset()
    },
    read(): Record<string, string | number> {
      const slip = s.slip ?? s.spareSlip
      return {
        '왼쪽 앞발': state(),
        '지지 중':
          s.feet
            .filter((f) => f.planted)
            .map((f) => f.key)
            .join(' · ') || '딛기 전',
        '어깨 높이': digits(s.feet[0].hip[1] * 100) + ' cm',
        '판 위 미끄러짐': slip === undefined ? '잠금 해제' : digits(slip * 1000) + ' mm',
        '발 떼기 / 닿기': (s.release < 0 ? '—' : s.release) + ' / ' + (s.plant || '—') + ' 틱',
        '도달 오차': digits(s.reach * 1000) + ' mm',
        골격: s.joints + ' 관절 · ' + s.legCount + '발',
      }
    },
    support() {
      return {
        '보조판 판정': candidate(),
        '앞발 목표': point(s.target),
        '앞판 한계': digits(s.boundary * 100) + ' cm',
      }
    },
    trace(part: string) {
      const foot = s.feet.find((f) => part.endsWith('· ' + f.key))
      if (foot)
        return [
          part,
          part.includes('발바닥') ? '발목 끝점 100%' : '윗마디 중앙 · 두 관절 각 50%',
          point(foot.paw),
          '발목 ' + point(foot.ankle),
          '무릎 ' + point(foot.knee),
          '어깨/골반 ' + point(foot.hip),
          foot.key === 'L0' && !s.walking && s.plates
            ? [
                state(),
                candidate(),
                s.local && foot.planted ? '판 로컬 ' + point(s.local) : '다음 목표 ' + point(s.target),
              ].join(' · ')
            : (foot.planted ? '지지' : '스윙') + ' · 위상 ' + foot.phase.toFixed(2),
          foot.planted
            ? s.walking || s.plates
              ? 'contact.project'
              : '기준 자세'
            : 'gait.footTrajectory',
          'solveRigidChain',
          'legs ' + s.legCount + ' · length ' + s.signature.split('/')[1] + ' · spine ' + s.spine,
        ].join(' → ')
      if (/(?:발바닥|관절) · [LR]\d+$/.test(part))
        return part + ' · 현재 몸에는 이 관절이 없습니다. 다리 수를 확인하세요.'
      if (part.includes('꼬리') && !s.tail) return '꼬리 마디가 없어 부착점이 제거되었습니다.'
      if (part.includes('꼬리')) return '꼬리 ' + s.tail + '마디 → 척추 회전 · 바람 → 단면 변형'
      return [part, '몸 ' + s.signature, '등 부착점', 'skeleton.socket → pose.forward'].join(' → ')
    },
  }
}

export const animalControls: Control[] = [
  { key: 'legs', label: '다리', min: 2, max: 8, step: 2, initial: 4, unit: '개' },
  { key: 'length', label: '다리 길이', min: 0.85, max: 1.2, step: 0.05, initial: 1, unit: '배' },
  { key: 'tail', label: '꼬리 마디', min: 0, max: 12, step: 1, initial: 7, unit: '개' },
  { key: 'spine', label: '척추 길이', min: 0.8, max: 1.2, step: 0.05, initial: 1, unit: '배' },
]
const terrain: Control = {
  key: 'terrain',
  label: '지면',
  min: 0,
  max: 2,
  step: 1,
  initial: 0,
  options: ['평지', '경사', '턱'],
}
const speed: Control = {
  key: 'speed',
  label: '보행 속도',
  min: 0,
  max: 1.2,
  step: 0.05,
  initial: 0,
  unit: 'm/s',
}
const muscle: Control = {
  key: 'muscle',
  label: '허벅지 보정',
  min: 0,
  max: 1,
  step: 1,
  initial: 1,
  options: ['끔', '켬'],
}
const controls: Control[] = [
  {
    key: 'slide',
    label: '앞판 밀기',
    min: 0,
    max: 0.72,
    step: 0.01,
    initial: 0,
    unit: 'm',
    hint: '20 cm 밀어 발판과 발을 비교하세요. 보행 중에는 주황 표식으로 이동 목표를 바꿉니다.',
  },
  { key: 'push', label: '한 번 밀기', min: 0, max: 1000000, step: 1, initial: 0, action: true },
  { key: 'support', label: '보조판', min: 0, max: 1, step: 1, initial: 1, options: ['제거', '설치'] },
  { key: 'spare', label: '보조판 위치', min: 0.45, max: 0.85, step: 0.05, initial: 0.55, unit: 'm' },
  { key: 'drop', label: '앞판 내리기', min: 0, max: 0.1, step: 0.01, initial: 0, unit: 'm' },
  speed,
  terrain,
  ...animalControls,
  muscle,
]
const bodyControls: Control[] = [...animalControls, { ...speed, initial: 0.45 }, terrain, muscle]

function createStation(comparison: boolean): Station {
  const root = new T.Group(),
    p = palette()
  const decks = [new T.Group(), new T.Group()]
  const animal = createAnimal()
  const reference = comparison ? createAnimal() : undefined
  const perching = new T.Group(),
    moving = new T.Group(),
    spare = new T.Group(),
    rear = new T.Group()
  const floor = 0.42
  let push = 0,
    drive = -1,
    lastSlide = 0,
    travelX = 0,
    goalX = 0,
    settling = false,
    track = false
  const toggles = comparison ? bodyControls : controls
  const keySet = new Set(toggles.map((c) => c.key))
  const defaults = Object.fromEntries(toggles.map((c) => [c.key, c.initial]))
  const tracks = [animal, reference].flatMap((item, i) => {
    if (!item) return []
    const deck = decks[i]
    root.add(deck)
    deck.position.set(comparison ? (i === 0 ? 1.1 : -1.1) : 0, 0, 0)
    deck.scale.setScalar(comparison ? 0.72 : 1.26)
    mount(deck, item.root, [0, floor, 0])
    item.root.traverse((o) => {
      if (!(o instanceof T.Mesh)) return
      if (i) {
        // The left body is the immutable reference. Only the shared belt speed
        // may be changed from it, even when the right one has a different rig.
        o.name += ' · 원형'
        o.userData.control = 'speed'
      } else if (!keySet.has(o.userData.control)) {
        o.userData.control = o.name.startsWith('발바닥') ? 'length' : 'spine'
      }
    })
    box(deck, p.dark, [2.94, 0.154, 1.78], [0, 0.084, 0], '받침')
    box(deck, i === 0 ? p.enamel : p.rim, [2.87, 0.066, 1.72], [0, 0.18, 0], '지면 틀')
    const belt = mount(deck, new T.Group())
    const flat = mount(belt, new T.Group())
    const incline = mount(belt, new T.Group())
    const stairs = mount(belt, new T.Group())
    const lane = (o: T.Group, x: number, h: number, w: number, yaw = 0) => {
      const piece = box(o, p.rubber, [w, 0.073, 1.02], [x, floor + h - 0.0365, 0], '보행면', 'terrain')
      piece.rotation.z = yaw
      for (const sign of [-1, 1]) {
        const trim = box(
          o,
          i ? p.rim : p.brass,
          [w, 0.037, 0.042],
          [x, floor + h - 0.019, sign * 0.535],
          '목표면',
          'terrain',
        )
        trim.rotation.z = yaw
      }
    }
    lane(flat, 0, 0, 2.64)
    lane(incline, -0.91, 0, 0.82)
    lane(incline, 0.1, 0.075, Math.hypot(0.15, 1.2), Math.atan(0.15 / 1.2))
    lane(incline, 1.01, 0.15, 0.62)
    lane(stairs, -0.51, 0, 1.62)
    lane(stairs, 0.81, 0.12, 1.02)
    const bars = Array.from({ length: 9 }, (_, j) =>
      box(
        flat,
        p.rim,
        [j === 0 ? 0.046 : 0.011, 0.003, 1.016],
        [0, floor + 0.002, 0],
        '보행 간격',
        'speed',
      ),
    )
    for (const side of [-1, 1])
      for (const x of [-1.17, 1.17]) cyl(belt, p.rim, 0.076, 0.22, [x, 0.293, side * 0.376], '기둥')
    box(deck, p.rubber, [0.9, 0.046, 0.161], [-0.78, 0.214, 0.706], '속도 눈금', 'speed')
    for (let n = 0; n <= 6; n++)
      box(
        deck,
        p.ivory,
        [0.014, 0.006, n % 2 ? 0.039 : 0.076],
        [-1.14 + n * 0.12, 0.239, 0.69],
        '속도 눈금',
        'speed',
      )
    const slider = box(
      deck,
      p.orange,
      [0.115, 0.071, 0.203],
      [-1.14, 0.251, 0.706],
      '보행 손잡이',
      'speed',
    )
    return [{ item, belt, bars, flat, incline, stairs, slider }]
  })
  const goal = mount(tracks[0].belt, new T.Group())
  if (!comparison) {
    box(
      tracks[0].belt,
      p.dark,
      [0.83, 0.061, 0.106],
      [0.27, floor - 0.038, 0.68],
      '보행 목표 눈금',
      'slide',
    )
    box(goal, p.orange, [0.128, 0.054, 0.242], [0, floor, 0.68], '보행 목표', 'slide')
    box(goal, p.ivory, [0.021, 0.008, 0.176], [0, floor + 0.029, 0.68], '보행 목표 중심선', 'slide')
    decks[0].add(perching)
    perching.add(moving, spare, rear)
    const panel = (
      parent: T.Group,
      x: number,
      z: number,
      w: number,
      d: number,
      key: string,
      name: string,
      orange = false,
    ) => {
      box(parent, p.dark, [w, 0.077, d], [x, floor - 0.061, z], name, key)
      box(
        parent,
        orange ? p.orange : p.ivory,
        [w - 0.01, 0.03, d - 0.01],
        [x, floor - 0.015, z],
        name,
        key,
      )
      cyl(parent, p.brass, 0.077, 0.138, [x, 0.27, z], name, key)
    }
    const rocker = mount(perching, new T.Group())
    // The support switch remains physically accessible after the board retracts.
    box(rocker, p.dark, [0.176, 0.06, 0.196], [0.032, 0.242, 0.706], '보조판 스위치', 'support')
    cyl(rocker, p.ivory, 0.057, 0.052, [0.032, 0.282, 0.706], '보조판 스위치', 'support')
    box(perching, p.orange, [0.191, 0.06, 0.198], [-0.177, 0.247, 0.706], '밀기 단추', 'push')
    panel(perching, -0.54, -0.23, 1.08, 0.39, 'length', '뒷발 받침')
    panel(rear, -0.5, 0.23, 1, 0.39, 'length', '뒷발 받침')
    panel(perching, 0.52, -0.23, 1.01, 0.39, 'length', '오른쪽 받침')
    panel(moving, 0, 0.23, 0.376, 0.38, 'slide', '왼쪽 앞판', true)
    box(moving, p.ivory, [0.017, 0.003, 0.361], [0.032, floor + 0.001, 0.23], '앞판 기준선', 'slide')
    box(moving, p.brass, [0.185, 0.085, 0.092], [0, floor - 0.048, 0.448], '앞판 손잡이', 'slide')
    panel(spare, 0, 0.645, 0.373, 0.326, 'spare', '보조판')
    spare.position.y = 0.065
    for (const z of [0.11, 0.35, 0.645])
      box(
        perching,
        p.brass,
        [1.72, 0.031, 0.046],
        [0.56, 0.223, z],
        '이동 축',
        z === 0.645 ? 'spare' : 'slide',
      )
    for (let i = 0; i < 16; i++)
      box(
        perching,
        p.ivory,
        [0.013, i % 5 ? 0.025 : 0.055, 0.008],
        [0.49 + 0.05 * i, 0.148, 0.87],
        '5 cm 눈금',
        'slide',
      )
  }
  return {
    root,
    step(values, dt, show) {
      const v = { ...defaults, ...values }
      if (lastSlide !== v.slide) drive = -1
      if (v.push > push) drive = 0
      push = v.push
      lastSlide = v.slide
      // Move the body toward the orange floor mark. Any remaining travel
      // runs under its feet as belt motion, with one shared distance budget.
      if (!comparison) {
        goalX = (v.slide * 2) / 3
        goal.position.x = goalX
        const dx = v.speed ? goalX - travelX : v.terrain ? 0 : -travelX
        const advance = dt * (v.speed || 0.96)
        travelX += Math.max(-advance, Math.min(advance, dx))
        animal.root.position.x = travelX
      }
      track = comparison || !!v.speed || !!v.terrain || settling || !!travelX
      if (track) drive = -1
      if (drive >= 0) {
        drive += dt
        if (drive >= 4) drive = -1
      }
      // A stroke starts and ends at the user's actual setting. Hold at the far
      // end for 0.8 s to make the support change easy to inspect.
      const span = Math.max(0, Math.min(1, drive / 1.6, (4 - drive) / 1.6))
      const far = v.slide > 0.42 ? 0 : 0.7
      const slide = v.slide + (far - v.slide) * 0.5 * (1 - Math.cos(Math.PI * span))
      perching.visible = !track
      const start = v.legs === 2 ? 0 : 0.43 * v.spine + 0.06
      const end = start - 0.19
      rear.position.x = end
      rear.scale.x = 1.045 + end
      moving.position.set(start + slide, -v.drop, 0)
      spare.visible = !!v.support
      spare.position.x = v.spare
      tracks.forEach(({ item, belt, bars, flat, incline, stairs, slider }, i) => {
        slider.position.x = -1.14 + v.speed * 0.6
        const frame = item.update(
          i
            ? { speed: v.speed, terrain: v.terrain }
            : {
                ...v,
                plates: !track,
                travelX,
                slide: track ? 0 : slide,
                drop: track ? 0 : v.drop,
              },
          dt,
          show,
        )
        if (!i) settling = frame.walking
        belt.visible = track
        flat.visible = v.terrain === 0
        incline.visible = v.terrain === 1
        stairs.visible = v.terrain === 2
        for (const [k, bar] of bars.entries())
          bar.position.x = ((((k * 0.29 - frame.offset + travelX) % 2.61) + 2.61) % 2.61) - 1.305
      })
    },
    reset() {
      push = 0
      drive = -1
      travelX = goalX = 0
      settling = track = false
      lastSlide = 0
      for (const t of tracks) t.item.reset()
    },
    read() {
      return comparison
        ? { 원형: '왼쪽 · 네 발', ...animal.read() }
        : {
            '현재 조작': track
              ? '보행면 · 평지 0 m/s로 판 복귀'
              : digits(moving.position.x * 100) + ' cm · 앞판 위치',
            ...animal.read(),
            ...(track
              ? { '이동 / 목표': digits(travelX * 100) + ' / ' + digits(goalX * 100) + ' cm' }
              : animal.support()),
          }
    },
    trace(part) {
      if (reference && part.endsWith(' · 원형'))
        return '왼쪽 원형 · ' + reference.trace(part.slice(0, -5))
      if (part.includes('보행 목표'))
        return (
          '주황 표식 → 앞판 위치의 ⅔ → 이동 목표 ' + digits(goalX * 100) + ' cm → 보행 속도에 맞춰 이동'
        )
      if (part.includes('속도') || part.includes('보행'))
        return '보행 속도 → gait.frequency → 판 좌표의 발 고정 → 정지 시 순차 착지'
      if (part.includes('앞판'))
        return '앞판 → slide / drop → contact.lock → ' + animal.trace('발바닥 · L0')
      if (part.includes('보조판'))
        return '보조판 → support / spare → ' + animal.support()['보조판 판정'] + ' → 왼쪽 앞발 L0'
      return animal.trace(part)
    },
  }
}

export const step: Device = {
  id: 'step',
  title: '디딤판',
  number: '01',
  instruction: '주황 판을 밀고 보조판을 빼 보세요. 보행 중에는 바닥의 주황 표식을 끌어 목표를 바꿉니다.',
  controls,
  create: () => createStation(false),
}
export const body: Device = {
  id: 'body',
  title: '몸 만들기',
  number: '06',
  instruction: '오른쪽 몸의 다리와 길이를 바꿔 왼쪽과 비교하세요.',
  controls: bodyControls,
  create: () => createStation(true),
}
