import * as T from 'three'
import { box, cyl, dot, hoop, mesh, mount, palette, type Palette } from './arm-kit'
import { createAnimal, animalControls } from './creature'
import { clamp, gauge, radians, repeats, tau, trigger } from './force-kit'
import { createBounce, ballRadius, membraneRadius, type Transfer } from './force-physics'
import type { Device, Station, Values, Overlays } from './types'

export { createBounce, type Transfer } from './force-physics'
export { createCape } from './force-kit'
export { wind } from './force-wind'

const deck = 0.56
type Bounce = ReturnType<typeof createBounce>
type Animal = ReturnType<typeof createAnimal>

/** Displace a radial surface around the load. The stitched perimeter stays fixed. */
function trampoline(root: T.Group, key?: string) {
  const rings = 15,
    sectors = 48
  const geo = new T.BufferGeometry()
  const pos = new T.BufferAttribute(new Float32Array((rings * sectors + 1) * 3), 3).setUsage(
    T.DynamicDrawUsage,
  )
  const color = new T.BufferAttribute(new Float32Array(pos.count * 3), 3)
  const index: number[] = []
  const q = (r: number, k: number) => (r === 0 ? 0 : 1 + (r - 1) * sectors + (k % sectors))
  const white = new T.Color(0xe4d8b6),
    dark = new T.Color(0x146061),
    orange = new T.Color(0xe67a3e)
  for (let r = 1; r <= rings; r++)
    for (let k = 0; k < sectors; k++) {
      const a = q(r, k),
        b = q(r, k + 1),
        c = q(r - 1, k),
        d = q(r - 1, k + 1)
      index.push(a, c, b)
      if (r > 1) index.push(c, d, b)
      const dye = r === 4 || r === 13 || k % 12 === 0 ? white : r < 3 ? orange : dark
      color.setXYZ(a, dye.r, dye.g, dye.b)
    }
  color.setXYZ(0, 1, 0.37, 0.1)
  geo.setAttribute('position', pos)
  geo.setAttribute('color', color)
  geo.setIndex(index)
  const mat = mesh(
    root,
    geo,
    new T.MeshStandardMaterial({ side: T.DoubleSide, roughness: 0.78, vertexColors: true }),
    key ? '탄성막 · 중심 접촉' : '기준 탄성막 · 중심 접촉',
    [0, deck, 0],
    key,
  )
  const net = mesh(
    root,
    geo,
    new T.MeshBasicMaterial({ wireframe: true, color: 0x89e3cc }),
    key ? '고정 가장자리 · 신장' : '기준 가장자리 · 신장',
    [0, deck + 0.002, 0],
    key,
  )
  net.castShadow = false
  net.raycast = () => {}
  // Keep material coordinates fixed. The load moves relative to the weave,
  // not vice versa. Precompute the rim distance for each rest vertex.
  const bind = Array.from({ length: pos.count }, (_, i) => {
    const t = i === 0 ? 0 : Math.ceil(i / sectors) / rings,
      theta = (tau * ((i - 1) % sectors)) / sectors
    const x = membraneRadius * t * Math.cos(theta),
      z = membraneRadius * t * Math.sin(theta)
    return { x, z, edge: membraneRadius * (1 - t) }
  })
  let lastX = NaN,
    lastY = NaN,
    span = -1
  return (x: number, delta: number, load: number, overlay: boolean, elastic: boolean) => {
    mat.visible = elastic
    net.visible = overlay && elastic
    if (x === lastX && lastY === delta && load === span) return
    lastX = x
    lastY = delta
    span = load
    const flat = load ? 0.49 : 0.127
    bind.forEach((point, i) => {
      const radial = Math.hypot(point.x - x, point.z)
      const r = Math.max(0, radial - flat)
      const d = point.edge === 0 ? 1 : r / (r + point.edge)
      let y = delta * (1 - d * d * (3 - 2 * d))
      // Do not let the free span penetrate the rounded edge of an off-centre ball.
      if (!load && delta < 0 && radial < ballRadius)
        y = Math.min(y, delta + ballRadius - Math.sqrt(ballRadius ** 2 - radial ** 2))
      pos.setXYZ(i, point.x, y, point.z)
    })
    pos.needsUpdate = true
    geo.computeVertexNormals()
    geo.computeBoundingSphere()
    mat.receiveShadow = true
  }
}

function lane(base: T.Group, p: Palette, trial: boolean) {
  const root = mount(base, new T.Group(), [trial ? 1.07 : -1.07, 0, 0])
  const accent = trial ? p.orange : p.rim
  const tension = trial ? 'tension' : undefined
  const sim = createBounce()
  // Anchored suspension and exposed latch brackets.
  cyl(root, p.dark, 1, 0.095, [0, 0.075, 0], '하부 받침')
  cyl(root, p.brass, 0.96, 0.028, [0, 0.13, 0], '압축 한계')
  repeats(root, new T.CylinderGeometry(0.044, 0.06, 0.42, 12), p.enamel, 8, '고정 다리', (m, i) => {
    m.position.set(0.91 * Math.cos((tau * i) / 8), 0.32, 0.91 * Math.sin((tau * i) / 8))
  })
  const rim = hoop(root, p.dark, 0.959, [0, deck, 0], '테두리 지지대', tension, 0.062)
  rim.rotation.x = Math.PI / 2
  repeats(
    root,
    new T.BoxGeometry(0.053, 0.037, 0.14),
    accent,
    24,
    '장력 클램프',
    (m, i) => {
      const a = (i * tau) / 24
      m.position.set(0.924 * Math.sin(a), deck + 0.017, 0.924 * Math.cos(a))
      m.rotation.y = a
    },
    tension,
  )
  const net = trampoline(root, tension)
  // A separate flush top distinguishes a rigid stop from a tensioned surface.
  const plate = cyl(
    root,
    p.rim,
    membraneRadius,
    0.029,
    [0, deck - 0.0145, 0],
    '고정판 · 접촉',
    'membrane',
  )
  const bullseye = hoop(root, p.dark, 0.36, [0, deck + 0.005, 0], '고정판 · 중심', 'membrane', 0.007)
  bullseye.rotation.x = Math.PI / 2
  const lock = mount(root, new T.Group(), [0, 0.375, 0.951])
  if (!trial) {
    box(lock, p.brass, [0.17, 0.105, 0.046], [0, 0, 0], '기준 칸 · 잠금')
    hoop(lock, p.brass, 0.058, [0, 0.066, 0], '기준 칸 · 잠금', undefined, 0.014)
    dot(lock, p.dark, 0.021, [0, 0, 0.022], '기준 칸 · 잠금')
  }
  const rail = mount(root, new T.Group(), [trial ? 0.81 : -0.81, deck, -0.39])
  box(rail, p.dark, [0.123, 2.87, 0.113], [0, 1, 0], '낙하 높이 눈금')
  repeats(rail, new T.BoxGeometry(0.053, 0.012, 0.012), p.ivory, 56, '5 cm 눈금', (m, i) => {
    m.position.set(0, i * 0.05 - 0.4, 0.058)
    m.scale.x = i % 10 === 8 ? 1.95 : i % 2 === 0 ? 1.36 : 1
  })
  const low = box(rail, p.orange, [0.235, 0.03, 0.09], [0, 0, 0.08], '최대 압축')
  const high = box(rail, p.enamel, [0.235, 0.035, 0.09], [0, 0, 0.08], '첫 반동 높이')
  // Two corner strips define each wall without hiding the contact silhouette.
  repeats(
    root,
    new T.BoxGeometry(0.018, 2.39, 0.036),
    p.rim,
    4,
    '측면 가이드',
    (m, i) => {
      m.position.set(i < 2 ? -0.839 : 0.839, deck + 1.195, i % 2 === 0 ? -0.17 : 0.17)
    },
    trial ? 'angle' : undefined,
  )
  const pivot = mount(root, new T.Group(), [0, deck + 2.39, 0])
  box(pivot, p.dark, [1.9, 0.105, 0.107], [0, 0, 0], '낙하 가이드')
  box(pivot, accent, [0.35, 0.1, 0.26], [0, -0.04, 0], '방출 레버', 'release')
  const direction = gauge(root, p, 'angle')
  direction.position.set(trial ? 0.49 : -0.49, deck + 1.94, 0.1)
  const orb = mount(root, new T.Group())
  dot(orb, accent, 0.17, [0, 0, 0], trial ? '시험구' : '기준구', 'release')
  for (let i = 0; i < 3; i++) {
    const ring = hoop(orb, i === 0 ? p.dark : p.brass, 0.169, [0, 0, 0], '공의 회전', 'toss', 0.006)
    ring.rotation.y = (i * Math.PI) / 3
  }
  if (!trial)
    direction.traverse((o) => {
      if (o.name) o.name = '기준 ' + o.name
      delete o.userData.control
    })
  // Keep the impact visible even when rigid contact only lasts one substep.
  const contact = hoop(
    root,
    p.mark,
    0.16,
    [0, 0, 0],
    trial ? '접촉면 · 시험' : '접촉면 · 기준',
    undefined,
    0.01,
  )
  contact.rotation.x = Math.PI / 2
  const shaft = cyl(root, p.ink, 0.008, 1, [0, 0, 0], '공의 중심축')
  let creature: Animal | undefined
  let crouch = 0,
    velocity = 0,
    shoulder = 0,
    paws = 0
  return {
    sim,
    get body() {
      return { crouch, shoulder, paws }
    },
    reset() {
      creature?.reset()
      crouch = velocity = shoulder = paws = 0
    },
    trace(name: string) {
      return creature?.trace?.(name)
    },
    draw(v: Values, show: Overlays, dt: number, missing = false) {
      const liveLoad = missing ? 0 : v.load
      plate.visible = bullseye.visible = !v.membrane
      if (liveLoad && !creature) {
        creature = createAnimal()
        creature.root.scale.setScalar(0.44)
        creature.root.traverse((m) => {
          if (!m.name) return
          if (!trial) {
            m.name = '기준 ' + m.name
            delete m.userData.control
          } else if (!animalControls.some((c) => c.key === m.userData.control))
            m.userData.control = 'load'
        })
        root.add(creature.root)
      }
      const x = sim.x,
        y = sim.height
      const s = sim.stats
      if (creature) {
        creature.root.visible = !!liveLoad
        if (liveLoad) {
          // Inertial response retains downward travel after the feet touch.
          const target = s.frameContact ? Math.min(1, Math.max(0, -sim.displacement * 6 + 0.2)) : 0
          velocity += ((target - crouch) * 430 - velocity * 26) * dt
          crouch = clamp(crouch + velocity * dt, 0, 1)
          creature.root.position.set(x, deck + y, 0)
          const pose = creature.update(
            {
              legs: v.legs,
              length: v.length,
              tail: v.tail,
              spine: v.spine,
              crouch,
              lean: sim.vx * 0.08,
            },
            dt,
            { ...show, contacts: show.contacts && s.frameContact },
          )
          shoulder = pose.feet[0].hip[1] * creature.root.scale.y + y
          paws = s.frameContact ? pose.feet.filter((f) => Math.abs(f.paw[1]) < 0.01).length : 0
        }
      }
      orb.visible = !liveLoad && !missing
      orb.position.set(x, deck + y + 0.17, 0)
      orb.rotation.z = sim.spin
      shaft.visible = show.bones && !liveLoad && !missing
      shaft.position.copy(orb.position)
      shaft.scale.y = 0.44
      contact.visible = show.contacts && s.frameContact && !missing
      contact.position.set(s.contactX, deck + sim.displacement + 0.018, 0)
      direction.rotation.z = trial && !v.load ? radians(v.angle) : 0
      direction.scale.setScalar(trial ? v.gravity / 9.81 : 1)
      low.visible = s.firstContact >= 0 && !missing
      low.position.y = -s.deepest
      high.visible = Number.isFinite(s.peak) && !missing
      high.position.y = high.visible ? s.peak : 0
      net(missing ? 0 : s.contactX, missing ? 0 : sim.displacement, liveLoad, show.surface, !!v.membrane)
    },
  }
}
export interface DropStation extends Station {
  send(): Transfer | undefined
  receive(value: Transfer): void
}
const seconds = (x: number) => (x < 0 ? '미접촉' : x.toFixed(3) + ' s')
const depth = (x: number) => (100 * x).toFixed(1) + ' cm'
const peak = (x: number) => (Number.isFinite(x) ? depth(x) : '—')
const status = (b: Bounce) =>
  b.held
    ? '대기'
    : b.stats.contact
      ? '지지'
      : Math.abs(b.speed) < 1e-6
        ? '체공'
        : b.speed > 0
          ? '상승'
          : '낙하'
function createDrop(): DropStation {
  const root = new T.Group(),
    p = palette(),
    ref = lane(root, p, false),
    trial = lane(root, p, true)
  let last: Values | undefined
  let missing = false
  let parked: Transfer | undefined
  const b = trial.sim
  const wheel = mount(root, new T.Group(), [1.07, 0.4, 1.04])
  hoop(wheel, p.orange, 0.166, [0, 0, 0], '장력 휠', 'tension', 0.023)
  for (let i = 0; i < 3; i++)
    box(wheel, p.brass, [0.3, 0.021, 0.025], [0, 0, 0], '장력 휠', 'tension').rotation.z =
      (i * Math.PI) / 3
  dot(wheel, p.dark, 0.05, [0, 0, 0.014], '장력 휠', 'tension')
  const handle = mount(root, new T.Group(), [0, 0.55, 0.65])
  cyl(handle, p.brass, 0.024, 0.39, [0, 0.19, 0], '중력 레버', 'gravity')
  dot(handle, p.orange, 0.072, [0, 0.39, 0], '중력 레버', 'gravity')
  // Separate physical controls let the viewer change one factor at a time.
  const switchBase = mount(root, new T.Group(), [0, 0.324, 0.69])
  box(switchBase, p.dark, [0.405, 0.206, 0.158], [0, 0, 0], '바닥 전환', 'membrane')
  box(switchBase, p.dark, [0.24, 0.106, 0.145], [0, 0.157, 0], '중력 받침', 'gravity')
  box(switchBase, p.dark, [0.96, 0.075, 0.082], [0, -0.088, -0.177], '공용 연결대', 'membrane')
  const toggle = box(switchBase, p.orange, [0.125, 0.126, 0.063], [0, 0, 0.091], '바닥 전환', 'membrane')
  const dial = mount(root, new T.Group(), [1.68, 0.36, 0.82])
  dial.rotation.y = 0.52
  cyl(root, p.dark, 0.03, 0.35, [1.6, 0.36, 0.68], '감쇠 축', 'damping').rotation.set(
    Math.PI / 2,
    0.52,
    0,
  )
  cyl(dial, p.dark, 0.117, 0.08, [0, 0, 0], '감쇠 조절', 'damping').rotation.x = Math.PI / 2
  hoop(dial, p.brass, 0.108, [0, 0, 0.037], '감쇠 조절', 'damping', 0.013)
  box(dial, p.ivory, [0.024, 0.078, 0.03], [0, 0.05, 0.045], '감쇠 눈금', 'damping')
  function reset(height = 2) {
    for (const l of [ref, trial]) {
      l.reset()
      if (l !== trial || !missing) l.sim.reset(height)
    }
  }
  return {
    root,
    reset() {
      last = undefined
      parked = undefined
      reset()
    },
    send() {
      if (missing || last?.load) return undefined
      missing = true
      return b.state()
    },
    receive(value) {
      if (!missing) return
      missing = false
      if (last?.load) parked = { ...value }
      else b.setState(value)
    },
    step(v, dt, show) {
      if ((last?.load ?? 0) !== v.load) reset(v.load ? 0.84 : 2)
      if (parked && !v.load) {
        b.setState(parked)
        parked = undefined
      }
      const height = v.load ? 0.84 : 2
      const action = (key: string) => v[key] > (last?.[key] ?? 0)
      if (action('release') || action('toss')) {
        for (const l of [ref, trial]) {
          if (l === trial && missing) continue
          l.sim.release(height)
          if (action('toss') && !v.load) l.sim.toss()
          l.reset()
        }
      }
      const elastic = !!v.membrane
      ref.sim.step(dt, 9.81, 100, 20, elastic, 0, v.load ? 1 : 0)
      if (!missing) b.step(dt, v.gravity, v.tension, v.damping, elastic, v.load ? 0 : v.angle, v.load)
      toggle.position.x = elastic ? 0.102 : -0.102
      dial.rotation.z = 2.2 - v.damping * 0.044
      wheel.rotation.z = (v.tension - 100) * 0.06
      handle.rotation.z = 0.65 - v.gravity * 0.11
      ref.draw(v, show, dt)
      trial.draw(v, show, dt, missing)
      last = { ...v }
    },
    read() {
      const s = b.stats,
        refStats = ref.sim.stats
      return {
        시험구: missing ? '조립대로 이동' : status(b),
        '시험 높이': missing ? '—' : b.height.toFixed(3) + ' m',
        '시험 속도 · X / Y': missing ? '—' : b.vx.toFixed(2) + ' / ' + b.speed.toFixed(2) + ' m/s',
        '첫 접촉 · 기준 / 시험':
          seconds(refStats.firstContact) + ' / ' + (missing ? '—' : seconds(s.firstContact)),
        '처짐 · 기준 / 시험': depth(refStats.deepest) + ' / ' + (missing ? '—' : depth(s.deepest)),
        '이탈 시각': missing || s.releaseTime < 0 ? '—' : seconds(s.releaseTime),
        '이탈 속도': missing ? '—' : s.exitSpeed.toFixed(2) + ' m/s',
        '접촉 · 현재 틱': missing ? '—' : s.frameContact ? '접촉' : '분리',
        '현재 충격량': missing ? '—' : s.frameImpulse.toFixed(3) + ' N·s',
        '관통 깊이': missing ? '—' : (s.penetration * 1000).toFixed(2) + ' mm',
        '안정 시각': missing || s.settlingTime < 0 ? '—' : seconds(s.settlingTime),
        '첫째 / 둘째 반동': missing ? '—' : peak(s.peak) + ' / ' + peak(s.secondPeak),
        ...(last?.load && !missing
          ? {
              '시험 · 발 지지': trial.body.paws + '개',
              '어깨 · 막 기준 높이': depth(trial.body.shoulder),
              '다리 굽힘': (trial.body.crouch * 100).toFixed(1) + ' %',
              ...(parked ? { '회수한 공': '공 모드에서 재개' } : {}),
            }
          : {}),
        '옆벽 충돌': missing ? '—' : s.wallHits,
        '다리의 일': missing ? '—' : s.activeWork.toFixed(2) + ' J',
        '접촉 검사': missing
          ? '—'
          : s.penetration > 0.0001
            ? '관통'
            : s.bottomed
              ? '바닥 충돌'
              : s.leak
                ? '에너지 증가'
                : '정상',
      }
    },
    trace(name) {
      const baseline = name.includes('기준')
      const target = baseline ? ref : trial
      const stats = target.sim.stats
      const laneName = baseline ? '기준 칸' : '시험 칸'
      if (!baseline && missing) return '시험구 → 조립대에 전달됨 → 낙하대로 회수'
      if (last?.load && /발|다리|허벅지|어깨|골반/.test(name)) {
        const support = stats.frameContact ? target.body.paws + '발 지지' : '공중 · 발 고정 해제'
        return [laneName, support, target.trace(name), '낙하 대상(load)'].join(' → ')
      }
      if (/고정판|바닥 전환/.test(name))
        return 'membrane → ' + (last?.membrane ? '고정 가장자리와 탄성막' : '고정판 · 반발계수 0.76')
      if (/감쇠/.test(name))
        return 'damping ' + (last?.damping ?? 20) + '% → dynamics.spring → 첫 반동 ' + peak(stats.peak)
      if (/장력|탄성|신장|접촉면|최대 압축/.test(name)) {
        const t = baseline ? 100 : (last?.tension ?? 100)
        return [
          laneName,
          'tension ' + t + '%',
          last?.membrane
            ? '자연 길이 ' + depth(membraneRadius * (1 - 0.003 * (t ?? 100)))
            : '고정판 · 장력 미사용',
          '최대 처짐 ' + depth(stats.deepest),
          '충격량 ' + stats.frameImpulse.toFixed(3) + ' N·s',
        ].join(' → ')
      }
      const gravity = baseline ? 9.81 : (last?.gravity ?? 9.81)
      return [
        laneName,
        'gravity ' + gravity + ' m/s²',
        'angle ' + (baseline || last?.load ? 0 : (last?.angle ?? 0)) + '°',
        'dynamics.step',
        '첫 접촉 ' + seconds(stats.firstContact),
      ].join(' → ')
    },
  }
}
export const drop = {
  id: 'drop',
  number: '05A',
  title: '낙하대',
  instruction: '왼쪽은 기준 칸입니다. 공을 놓고 첫 접촉과 주황색 처짐 눈금을 비교하세요.',
  controls: [
    trigger('release', '동시에 놓기', '두 칸에서 같은 높이와 초기 속도로 놓습니다.'),
    {
      key: 'gravity',
      label: '중력',
      min: 0,
      max: 13.5,
      step: 0.09,
      initial: 9.81,
      unit: 'm/s²',
      hint: '1.62는 달, 9.81은 지표의 기준입니다.',
    },
    {
      key: 'membrane',
      label: '바닥',
      options: ['고정판', '탄성막'],
      min: 0,
      max: 1,
      step: 1,
      initial: 1,
    },
    { key: 'tension', label: '장력', min: 60, max: 125, step: 5, initial: 100, unit: '%' },
    { key: 'damping', label: '감쇠', min: 0, max: 100, step: 5, initial: 20, unit: '%' },
    { key: 'angle', label: '중력 방향', min: -90, max: 90, step: 5, initial: 0, unit: '°' },
    trigger('toss', '옆으로 던지기', '1.2 m/s로 던진 뒤 중력 방향을 돌려 보세요.'),
    {
      key: 'load',
      label: '낙하 대상',
      options: ['공', '몸 · 버티기', '몸 · 밀어내기'],
      min: 0,
      max: 2,
      step: 1,
      initial: 0,
    },
    ...animalControls,
  ],
  create: createDrop,
} satisfies Device
