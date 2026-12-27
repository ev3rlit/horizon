import type { Particle } from '@everlight/dynamics'
import * as T from 'three'
import { box, cyl, dot, hoop, mesh, mount, palette, between, V, type Palette } from './arm-kit'
import { bristles, nextTwig, rope, windGrid } from './force-physics'
import { clamp, radians, repeats, sail, tau, trigger } from './force-kit'
import { createAnimal, animalControls } from './creature'
import type { Device, Station, Values } from './types'

/** A finite conical jet. Evaluate the same field at each support, not one phase for every object. */
export function windAt(x: number, z: number, yaw: number, speed: number) {
  const u = x + 1.45,
    w = z + 1
  const angle = radians(yaw)
  const along = Math.sin(angle) * u + Math.cos(angle) * w
  if (along < 0) return 0
  const lateral = u * Math.cos(angle) - w * Math.sin(angle)
  const t = Math.max(0, 1 - (lateral / (0.54 + 0.32 * along)) ** 2)
  return (speed * t * t * (3 - 2 * t)) / (1 + 0.085 * along)
}

function blower(root: T.Group, p: Palette) {
  const base = mount(root, new T.Group(), [-1.45, 0, -1])
  cyl(base, p.dark, 0.47, 0.15, [0, 0.075, 0], '송풍기 받침')
  cyl(base, p.brass, 0.39, 0.045, [0, 0.16, 0], '선회 베어링', 'direction')
  cyl(base, p.enamel, 0.085, 1.55, [0, 0.93, 0], '송풍기 축', 'direction')
  const head = mount(base, new T.Group(), [0, 1.74, 0])
  const rotor = mount(head, new T.Group())
  const casing = mesh(
    head,
    new T.CylinderGeometry(0.5, 0.54, 0.34, 48, 1, true),
    p.enamel,
    '송풍기 덮개',
    [0, 0, 0],
    'direction',
  )
  casing.rotation.x = Math.PI / 2
  for (const side of [-1, 1])
    hoop(head, p.brass, side === 1 ? 0.5 : 0.54, [0, 0, side * 0.17], '노즐', 'direction', 0.036)
  for (let i = 0; i < 5; i++) {
    const cross = mount(rotor, new T.Group())
    cross.rotation.z = (tau * i) / 5
    const blade = dot(cross, p.orange, 0.21, [0.036, 0.253, 0], '회전날개', 'speed')
    blade.scale.set(0.405, 1, 0.18)
    blade.rotation.y = 0.38
    blade.rotation.z = -0.35
  }
  dot(head, p.dark, 0.124, [0, 0, 0.04], '돌풍', 'gust')
  dot(head, p.brass, 0.07, [0, 0, 0.118], '돌풍', 'gust')
  for (const r of [0.23, 0.37]) hoop(head, p.rim, r, [0, 0, 0.168], '보호망', 'direction', 0.009)
  repeats(
    head,
    new T.CylinderGeometry(0.01, 0.01, 0.97, 8),
    p.rim,
    4,
    '송풍기 보호망',
    (m, i) => {
      m.position.z = 0.175
      m.rotation.z = (Math.PI * i) / 4
    },
    'direction',
  )
  const handle = mount(head, new T.Group(), [0, -0.55, 0])
  cyl(handle, p.dark, 0.038, 0.77, [0, 0, 0.33], '송풍기 방향', 'direction').rotation.x = Math.PI / 2
  dot(handle, p.orange, 0.07, [0, 0, 0.72], '송풍기 방향', 'direction')
  return { head, rotor }
}
const initialTwig = (): Particle => ({
  position: [0, 0.82, 0] as const,
  velocity: [0, 0, 0] as const,
  inverseMass: 1,
})
function shrub(root: T.Group, p: Palette) {
  const node = mount(root, new T.Group(), [1.49, 0.67, 0.25])
  mesh(node, new T.CylinderGeometry(0.35, 0.26, 0.53, 32), p.enamel, '가지 받침', [0, -0.315, 0])
  cyl(node, p.brass, 0.37, 0.076, [0, -0.072, 0], '가지 밑동')
  const green = new T.MeshStandardMaterial({ color: 0x459572, roughness: 0.76 })
  const gold = new T.MeshStandardMaterial({ color: 0xc5bf62, roughness: 0.77 })
  const boughs = Array.from({ length: 4 }, (_, i) => {
    const branch = mount(node, new T.Group())
    branch.rotation.z = (i - 1.5) * 0.35
    branch.rotation.y = (i - 1.5) * 0.34
    branch.scale.setScalar(1.28 - 0.13 * Math.abs(i - 1.5))
    const shaft = mesh(
      branch,
      new T.CylinderGeometry(0.009, 0.024, 1, 10),
      p.brass,
      '가지 · 길이 제약',
      [0, 0.41, 0],
      'direction',
    )
    const foliage = mount(branch, new T.Group())
    for (let j = 0; j < 5; j++) {
      const side = j % 2 === 0 ? 1 : -1
      const leaf = dot(
        foliage,
        j === 4 ? gold : green,
        0.13,
        [j === 4 ? 0 : side * 0.09, 0.39 + j * 0.116, 0],
        '잎끝',
        'direction',
      )
      leaf.scale.set(0.44, 1, 0.105)
      leaf.rotation.set(0.18 * j, j * 0.32, j === 4 ? 0 : -side * 0.8)
    }
    return { shaft, foliage, state: initialTwig(), branch }
  })
  return {
    reset() {
      for (const b of boughs) b.state = initialTwig()
    },
    draw(speed: number, dt: number, yaw: number) {
      let tip = 0
      for (const [i, b] of boughs.entries()) {
        if (dt > 0) b.state = nextTwig(b.state, speed * (0.65 + 0.13 * i), dt, yaw - b.branch.rotation.y)
        const end = V(...b.state.position)
        between(b.shaft, V(), end)
        b.foliage.quaternion.copy(b.shaft.quaternion)
        tip = Math.max(tip, Math.hypot(end.x, end.z) * b.branch.scale.y)
      }
      return tip
    },
  }
}

function createWind(): Station {
  const root = new T.Group(),
    p = palette()
  const fan = blower(root, p)
  const fabric = sail(1.21, 1.02, 'speed')
  fabric.root.position.set(-0.82, 2.47, 0.17)
  root.add(fabric.root)
  const twig = shrub(root, p)
  const cable = rope()
  const lanyard = mount(root, new T.Group(), [0.95, 2.39, 0.15])
  const cords = Array.from({ length: 10 }, () =>
    cyl(lanyard, p.brass, 0.019, 1, [0, 0, 0], '양단 고정 줄', 'gust'),
  )
  const center = dot(lanyard, p.orange, 0.054, [0, 0, 0], '줄의 중심', 'gust')
  const supports = mount(root, new T.Group())
  for (const x of [-1.76, 1.84]) {
    box(supports, p.dark, [0.45, 0.11, 0.73], [x, 0.065, 0.1], '기둥 받침')
    cyl(supports, p.enamel, 0.058, 2.54, [x, 1.35, 0.14], '고정축')
    cyl(supports, p.brass, 0.078, 0.087, [x, 2.58, 0.14], '축 캡')
  }
  cyl(supports, p.dark, 0.047, 3.62, [0.04, 2.52, 0.14], '상부 가로대').rotation.z = Math.PI / 2
  const pegs = [-1.425, -0.215, 0.36, 1.54].map((x, i) => {
    const peg = cyl(
      supports,
      i === 1 ? p.orange : p.brass,
      0.042,
      0.18,
      [x, 2.46, 0.17],
      i === 1 ? '우측 고정핀' : '고정핀',
      i === 1 ? 'pin' : undefined,
    )
    return peg
  })
  const fixed = mount(root, new T.Group())
  for (const x of [-1.425, -0.215, 0.36, 1.54]) dot(fixed, p.mark, 0.047, [x, 2.44, 0.17], '고정점')
  const eyelet = hoop(root, p.brass, 0.04, [0, 0, 0], '우측 천 고리', 'pin', 0.009)
  const reel = cyl(root, p.ivory, 0.005, 1, [0, 0, 0], '우측 고정핀 회수 줄', 'pin')
  // A separate wisp on the far side of the rail, outside the blower cone.
  cyl(root, p.brass, 0.018, 0.232, [-1.866, 2.465, 0.14], '비교 가닥 고정축').rotation.z = Math.PI / 2
  cyl(root, p.rim, 0.009, 0.31, [-1.967, 2.308, 0.14], '비교용 고정 가닥')
  box(root, p.orange, [0.048, 0.13, 0.018], [-1.967, 2.15, 0.14], '비교용 고정 가닥')
  const animal = createAnimal()
  animal.root.scale.setScalar(0.54)
  const cart = mount(root, new T.Group(), [0, 0, 0.97])
  cart.add(animal.root)
  animal.root.position.y = 0.245
  box(cart, p.dark, [1.67, 0.12, 0.86], [0, 0.145, 0], '이동 받침', 'brake')
  box(cart, p.brass, [1.61, 0.044, 0.84], [0, 0.224, 0], '이동 받침', 'brake')
  for (const z of [0.64, 1.27])
    box(root, p.enamel, [2.41, 0.08, 0.063], [0, 0.049, z], '이동 축', 'brake')
  const crest = bristles()
  const bristleSegments = crest.guides.map((_, i) => {
    const node = mount(animal.back, new T.Group(), [(i - 2.5) * 0.056, 0, 0])
    return [0, 1].map(() => cyl(node, p.ivory, 0.009, 1, [0, 0, 0], '등 가닥 · 고정 뿌리', 'gust'))
  })
  const dial = mount(root, new T.Group(), [-1.65, 0.32, 1])
  cyl(dial, p.dark, 0.215, 0.595, [0, -0.015, 0], '풍속 손잡이', 'speed')
  cyl(dial, p.brass, 0.227, 0.025, [0, 0.296, 0], '풍속 손잡이', 'speed')
  const knob = mount(dial, new T.Group(), [0, 0.324, 0])
  cyl(knob, p.enamel, 0.189, 0.055, [0, 0, 0], '노즐 방향', 'direction')
  box(knob, p.ivory, [0.03, 0.02, 0.145], [0, 0.031, 0.09], '노즐 방향', 'direction')
  dot(knob, p.orange, 0.047, [0, 0.06, 0.147], '노즐 방향', 'direction')
  const burst = dot(dial, p.orange, 0.096, [0, 0.06, 0.205], '돌풍 손잡이', 'gust')
  const flow = mount(fan.head, new T.Group())
  for (const x of [-0.26, 0, 0.26]) {
    cyl(flow, p.ink, 0.008, 1.85, [x, 0, 1.12], '풍속장').rotation.x = Math.PI / 2
    mesh(flow, new T.ConeGeometry(0.044, 0.16, 14), p.ink, '풍속장', [x, 0, 2.05]).rotation.x =
      Math.PI / 2
  }
  let tick = 0,
    pulse = 0,
    travel = 0,
    rotorSpeed = 0,
    fabricWind = 0,
    branchWind = 0,
    cordWind = 0,
    animalWind = 0,
    last: Values | undefined,
    acceleration = 0,
    clothTip = 0,
    twigTip = 0,
    cordTip = 0
  const peaks = () => [0, 0, 0, 0].map(() => ({ tick: 0, displacement: 0 }))
  let max = peaks(),
    response = initialTwig(),
    origin = 0,
    destination = 0.31,
    cartVelocity = 0,
    field: ReturnType<typeof windGrid> | undefined,
    fieldSpeed = -1,
    fieldDirection = -1,
    furTip = 0
  return {
    root,
    reset() {
      crest.reset()
      animal.reset()
      fabric.reset()
      twig.reset()
      cable.reset()
      tick = pulse = travel = rotorSpeed = fan.rotor.rotation.z = cart.position.x = 0
      last = undefined
      response = initialTwig()
      origin = 0
      destination = 0.31
      acceleration = cartVelocity = 0
      field = undefined
      fieldDirection = fieldSpeed = -1
      max = peaks()
    },
    step(v, dt, show) {
      if (v.gust > (last?.gust ?? 0)) {
        pulse = 30
        max = peaks()
        tick = 0
      }
      if (v.brake > (last?.brake ?? 0)) {
        travel = 37
        origin = cart.position.x
        destination = origin > 0 ? -0.32 : 0.32
      }
      // Inspection at dt=0 must leave a gust's last completed tick observable.
      const speed =
        dt === 0 && last?.gust === v.gust && last.speed === v.speed && fieldSpeed >= 0
          ? fieldSpeed
          : Math.min(v.speed + (pulse > 0 ? 7 : 0), 10)
      const yaw = radians(v.direction)
      if (!field || fieldSpeed !== speed || fieldDirection !== v.direction) {
        fieldSpeed = speed
        fieldDirection = v.direction
        field = windGrid(
          (x, z) => windAt(x + fabric.root.position.x, z + fabric.root.position.z, v.direction, speed),
          yaw,
        )
      }
      fabricWind = windAt(-0.82, 0.17, v.direction, speed)
      branchWind = windAt(1.49, 0.25, v.direction, speed)
      cordWind = windAt(0.95, 0.15, v.direction, speed)
      fan.head.rotation.y = knob.rotation.y = yaw
      burst.scale.setScalar(speed > v.speed ? 0.72 : 1)
      flow.visible = show.bones
      flow.scale.z = Math.max(0.01, speed * 0.18)
      fixed.visible = show.contacts
      pegs[1].position.y = v.pin ? 2.46 : 2.615
      if (dt > 0) {
        acceleration = 0
        tick++
        rotorSpeed += (speed * 3 - rotorSpeed) * (1 - Math.exp(-dt * 10))
        fan.rotor.rotation.z += rotorSpeed * dt
        if (pulse > 0) pulse--
        if (travel > 0) {
          const previous = cart.position.x
          cart.position.x = origin + (destination - origin) * Math.min(1, (37 - travel) / 35)
          const velocity = (cart.position.x - previous) / dt
          acceleration = (velocity - cartVelocity) / dt
          cartVelocity = velocity
          travel--
        }
      }
      animalWind = windAt(cart.position.x, cart.position.z, v.direction, speed)
      if (dt > 0) {
        cable.step(cordWind * Math.cos(yaw), dt)
        crest.step(animalWind, dt, acceleration, yaw)
        if (Math.abs(acceleration) > 1e-5)
          response = { ...response, velocity: [0, 0, response.velocity[2] - acceleration * dt * 3.8] }
        response = nextTwig(response, animalWind * Math.cos(yaw), dt)
      }
      fabric.step(dt, field, 0, !!v.pin)
      const fabricPoints = fabric.state.points
      const attached = Boolean(v.pin) && fabric.state.remaining < 1e-9
      const right = fabricPoints[fabric.state.cols].position
      eyelet.position.copy(fabric.root.position).add(V(...right))
      reel.visible = Boolean(v.pin) && !attached
      if (reel.visible) between(reel, pegs[1].position, eyelet.position)
      fixed.children[0].position.copy(fabric.root.position).add(V(...fabricPoints[0].position))
      fixed.children[1].visible = attached
      fixed.children[1].position.copy(eyelet.position)
      fixed.children[2].position.copy(lanyard.position).add(V(...cable.points[0].position))
      fixed.children[3].position.copy(lanyard.position).add(V(...cable.points.at(-1)!.position))
      fabric.lattice.visible = show.surface
      animal.update(
        {
          legs: v.legs,
          length: v.length,
          tail: v.tail,
          spine: v.spine,
          wind: clamp(response.position[2] * 1.6, -1, 1),
          lean: clamp(-response.velocity[2] * 0.14, -0.5, 0.5),
        },
        dt,
        show,
      )
      twigTip = twig.draw(branchWind, dt, yaw)
      cords.forEach((m, i) =>
        between(m, V(...cable.points[i].position), V(...cable.points[i + 1].position)),
      )
      center.position.set(...cable.points[5].position)
      furTip = 0
      crest.guides.forEach(({ knots }, i) => {
        for (let j = 0; j < 2; j++)
          between(bristleSegments[i][j], V().fromArray(knots[j]), V().fromArray(knots[j + 1]))
        furTip = Math.max(furTip, Math.hypot(knots[2][0], knots[2][2]) * animal.root.scale.x)
      })
      clothTip = Math.abs(fabric.state.points.at(-1)!.position[2])
      cordTip = Math.abs(center.position.z)
      ;[clothTip, cordTip, twigTip, furTip].forEach((d, i) => {
        if (d > max[i].displacement) max[i] = { tick, displacement: d }
      })
      last = { ...v }
    },
    read() {
      const n = (x: number) => x.toFixed(2)
      const positions = max.map((m) => (m.tick ? String(m.tick) : '—'))
      return {
        '풍속 · 천 / 줄': [fabricWind, cordWind].map(n).join(' / ') + ' m/s',
        '풍속 · 가지 / 등': [branchWind, animalWind].map(n).join(' / ') + ' m/s',
        '천 / 줄 변위': [clothTip, cordTip].map((x) => n(x * 100)).join(' / ') + ' cm',
        '천 / 줄 최대 변위 틱': positions.slice(0, 2).join(' / '),
        '가지 / 털 최대 변위 틱': positions.slice(2).join(' / '),
        '돌풍 남은 시간': pulse + ' 틱',
        '우측 고정핀': !last?.pin ? '풀림' : fabric.state.remaining > 0 ? '회수 중' : '잠김',
        '가지 / 털 변위': [twigTip, furTip].map((x) => n(100 * x)).join(' / ') + ' cm',
        '고정점 오차':
          n(
            Math.hypot(
              ...fabric.state.points[0].position.map(
                (q, i) => q - fabric.state.initial.particles[0].position[i],
              ),
            ) * 1000,
          ) + ' mm',
        '받침 가속도': n(acceleration) + ' m/s²',
      }
    },
    trace(name) {
      const wind = 'direction ' + (last?.direction ?? 0) + '° → speed ' + fieldSpeed.toFixed(1) + ' m/s'
      const local = (v: number) => v.toFixed(2) + ' m/s'
      const distance = (v: number) => (v * 100).toFixed(1) + ' cm'
      if (name.includes('비교')) return '고정축 → 바람이 전달되지 않는 비교 가닥'
      if (/직물|고리|핀|고정점/.test(name))
        return [
          wind,
          'cloth.windLoads',
          'pin ' + (!last?.pin ? '해제' : fabric.state.remaining ? '회수 중' : '고정'),
          'cloth.step',
          '자유단 ' + distance(clothTip),
        ].join(' → ')
      if (/줄/.test(name))
        return [wind, local(cordWind), 'secondary.chain', '양끝 고정', '중심 ' + distance(cordTip)].join(
          ' → ',
        )
      if (/가닥/.test(name))
        return [
          '등 부착점',
          local(animalWind),
          '브레이크 ' + acceleration.toFixed(2) + ' m/s²',
          'strand.simulate',
          '털끝 ' + distance(furTip),
        ].join(' → ')
      if (/가지|잎/.test(name))
        return [
          wind,
          local(branchWind),
          'secondary.springBone',
          '길이 제한',
          '잎끝 ' + distance(twigTip),
        ].join(' → ')
      if (/송풍|노즐|회전날개|돌풍|풍속|보호망|바람길/.test(name))
        return [
          wind,
          '천 ' + local(fabricWind),
          '줄 ' + local(cordWind),
          '가지 ' + local(branchWind),
        ].join(' → ')
      if (/받침|이동 축|꼬리/.test(name))
        return [
          'brake',
          '받침 가속도 ' + acceleration.toFixed(2) + ' m/s²',
          'secondary.springBone',
          '꼬리',
        ].join(' → ')
      return animal.trace(name)
    },
  }
}
export const wind: Device = {
  id: 'wind',
  number: '05B',
  title: '바람길',
  instruction: '송풍기를 돌리고 돌풍을 보내세요. 바람이 멎은 뒤 천과 줄의 끝을 살펴보세요.',
  controls: [
    trigger('gust', '돌풍 0.5초', '30틱 동안 바람을 더합니다.'),
    {
      key: 'direction',
      label: '노즐 방향',
      min: 0,
      max: 90,
      step: 1,
      initial: 28,
      unit: '°',
      hint: '천은 28°, 가지는 67° 부근입니다.',
    },
    { key: 'speed', label: '기본 풍속', min: 0, max: 9, step: 0.5, initial: 0, unit: 'm/s' },
    {
      key: 'pin',
      label: '오른쪽 고정핀',
      min: 0,
      max: 1,
      step: 1,
      initial: 1,
      options: ['풀기', '고정'],
    },
    trigger('brake', '받침 급정지', '바람을 끄고 꼬리와 등 가닥을 확인하세요.'),
    ...animalControls,
  ],
  create: createWind,
}
