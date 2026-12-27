import * as T from 'three'
import { skeleton } from '@everlight/articulation'
import { kinematics } from '@everlight/kinematics'
import { pose } from '@everlight/pose'
import { rig } from '@everlight/rigging'
import { transform, quat, type Vec3 } from 'everlight-engine/spatial'
import type { Station, Device, Values, Overlays } from './types'
import {
  box,
  cyl,
  disc,
  dot,
  hoop,
  mount,
  palette,
  V,
  between,
  stand,
  rad,
  type Palette,
} from './arm-kit'
import { sections, sleeve } from './arm-shape'

const restingSection = sections(0, 0.5)[0]
const chain = ['shoulder', 'elbow', 'wrist']
const zero: Vec3 = [0, 0, 0]
const z: Vec3 = [0, 0, 1]
const shoulder = V(-1.14, 0.55, 0)
const size = 3 // Display scale. The rig, length controls and residuals are in metres.
const ringR = 0.2,
  wire = 0.044,
  padRadius = 0.038,
  pegRadius = 0.033
const approach = (x: number, goal: number, step: number) => x + Math.max(-step, Math.min(step, goal - x))
const frame = (length: number) =>
  pose.rest(
    skeleton.define('gripper', [
      skeleton.joint('shoulder', null),
      skeleton.joint('elbow', 'shoulder', { translation: [(length + 0.05) / 2, 0, 0] }),
      skeleton.joint('wrist', 'elbow', { translation: [(length - 0.05) / 2, 0, 0] }),
    ]),
  )
const knuckles = skeleton.define('fingers', [
  skeleton.joint('proximal', null),
  skeleton.joint('distal', 'proximal'),
])
const ready = pose.rest(knuckles)
const ch = rig.channel(rig.parameter('curl', [0, 1], 'ratio'), 'tick')
const fingers = rig.fingerCurl(
  ch,
  [
    { key: 'proximal', axis: z, limit: 0.13 },
    { key: 'distal', axis: z, limit: 0.64 },
  ],
  rig.define(knuckles, { channels: [ch], ports: ['curl'] }),
)

function gripMechanism(root: T.Group, p: Palette) {
  const group = mount(root, new T.Group())
  box(group, p.dark, [0.135, 0.29, 0.23], [-0.03, 0, 0], '손바닥', 'grip')
  box(group, p.ivory, [0.095, 0.22, 0.248], [-0.064, 0, 0], '손등', 'grip')
  const tips = [0, -0.082, 0, 0.082].map((height, i) => {
    const sign = i === 0 ? -1 : 1
    const label = i === 0 ? '엄지' : i + '번 손가락'
    const a = mount(group, new T.Group(), [0.021, height, sign * 0.102])
    const b = mount(a, new T.Group(), [0.106, 0, 0])
    box(a, p.rim, [0.118, 0.063, 0.05], [0.053, 0, 0], label + ' · 첫 마디', 'grip')
    cyl(a, p.brass, 0.035, 0.074, [0.106, 0, 0], label + ' · 중간 관절', 'grip')
    box(b, p.orange, [0.112, 0.058, 0.052], [0.055, 0, 0], label + ' · 끝 마디', 'grip')
    const tip = dot(b, p.rubber, padRadius, [0.11, 0, 0], label + ' · 접촉 패드', 'grip')
    const marker = dot(root, p.mark, 0.018, [0, 0, 0], label + ' · 접점')
    marker.raycast = () => {}
    return { a, b, sign, tip, marker, label }
  })
  function apply(curl: number, thumb: boolean, show: Overlays, center: T.Vector3) {
    const rotations = rig.evaluate(
      { curl: { value: curl, unit: 'ratio', clock: 'tick' } },
      ready,
      fingers,
    ).value.locals
    const contacts = tips.map(({ a, b, tip, marker, sign, label }, i) => {
      const on = i > 0 || thumb
      const first = on ? quat.angle(quat.identity(), rotations.proximal.rotation) : 0
      const end = on ? quat.angle(quat.identity(), rotations.distal.rotation) : 0
      const normal = V(),
        axis = V()
      // Intersect a spherical pad with the ring tube. Each digit stops at its own
      // contact fraction, so the three fingers can wrap the curved handle.
      function sweep(t: number) {
        a.rotation.y = -sign * (0.38 - first * t)
        b.rotation.y = sign * (0.09 + end * t)
        normal
          .copy(tip.position)
          .applyQuaternion(b.quaternion)
          .add(b.position)
          .applyQuaternion(a.quaternion)
          .add(a.position)
          .applyQuaternion(group.quaternion)
          .add(group.position)
          .sub(center)
        axis.set(normal.x, normal.y, 0)
        if (axis.lengthSq() < 1e-16) axis.x = -1
        axis.setLength(ringR)
        const distance = normal.sub(axis).length()
        normal.normalize()
        return distance - (padRadius + wire)
      }
      let gap = sweep(1)
      if (gap < 0) {
        let low = 0,
          high = 1
        for (let j = 0; j < 17; j++) {
          const middle = (low + high) / 2
          if (sweep(middle) < 0) high = middle
          else low = middle
        }
        gap = sweep(low)
      }
      const hit = on && gap >= -1e-6 && gap <= 2e-6
      marker.visible = show.contacts && hit
      marker.position.copy(center).add(axis).addScaledVector(normal, wire)
      return { hit, normal, gap, label }
    })
    const other = contacts.slice(1).filter((c) => c.hit)
    const opposed = contacts[0].hit && other.some((c) => contacts[0].normal.dot(c.normal) < -0.5)
    return { thumb: contacts[0].hit, fingers: other.length, opposed, contacts }
  }
  return { group, apply }
}
function bearing(root: T.Group, p: Palette, name: string, control: string, r: number) {
  const holder = mount(root, new T.Group())
  disc(holder, p.dark, r, 0.285, [0, 0, 0], name, control)
  for (const s of [-1, 1]) {
    disc(holder, p.brass, r * 0.86, 0.028, [0, 0, s * 0.153], name + ' · 테두리', control)
    disc(holder, p.enamel, r * 0.7, 0.04, [0, 0, s * 0.17], name + ' · 축', control)
    disc(holder, p.rim, r * 0.26, 0.047, [0, 0, s * 0.182], name + ' · 볼트', control)
  }
  return holder
}
const defaults: Values = {
  x: 0.4,
  wall: 0,
  depth: 0,
  arm: 0.65,
  pole: 18,
  grip: 0,
  fk: 0,
  shoulder: 70,
  elbow: 88,
  thumb: 1,
  mode: 1,
  angle: 0,
  active: 0,
  muscle: 0,
  mix: 0.5,
}
function buildArm(bench: boolean) {
  const root = new T.Group(),
    p = palette()
  stand(root, p)
  const swivel = mount(root, new T.Group(), [-1.14, 0.2, 0])
  cyl(swivel, p.dark, 0.39, 0.14, [0, 0.07, 0], '회전 받침')
  cyl(swivel, p.brass, 0.34, 0.042, [0, 0.15, 0], '회전축')
  cyl(swivel, p.enamel, 0.288, 0.16, [0, 0.226, 0], '어깨 기둥')
  const bearings = [
    bearing(root, p, '어깨', bench ? 'arm' : 'shoulder', 0.204),
    bearing(root, p, '팔꿈치', bench ? 'active' : 'pole', 0.175),
    bearing(root, p, '손목', bench ? 'angle' : 'depth', 0.125),
  ]
  const hand = gripMechanism(root, p)
  const rail = mount(root, new T.Group())
  box(rail, p.dark, [0.4, 1, 0.28], [0, 0.5, 0], '높이 레일', 'wall')
  box(rail, p.enamel, [0.31, 0.94, 0.016], [0, 0.5, 0.146], '눈금판', 'wall')
  const carriage = mount(root, new T.Group())
  box(carriage, p.brass, [0.38, 0.15, 0.32], [0, 0, 0], '벽 높이', 'wall')
  const peg = cyl(root, p.rim, pegRadius, 1, [0, 0, 0], '걸이', 'x')
  const ring = hoop(root, p.orange, ringR, [0, 0, 0], '목표 고리', 'wall', wire)
  const tick = new T.InstancedMesh(new T.BoxGeometry(0.112, 0.008, 0.009), p.ivory, 11)
  tick.name = '벽 높이 눈금'
  tick.userData.control = 'wall'
  rail.add(tick)
  for (let i = 0; i < 11; i++)
    tick.setMatrixAt(
      i,
      new T.Matrix4().makeScale(i % 5 === 0 ? 1.8 : 1, 1, 1).setPosition(0, 0.08 + i * 0.084, 0.16),
    )
  const mark = dot(root, p.mark, 0.051, [0, 0, 0], '손목 목표', 'wall')
  const liftWire = cyl(root, p.rubber, 0.014, 1, [0, 0, 0], '장력 줄')
  const bars = [0, 1].map((i) => {
    const label = i ? '아래팔' : '위팔'
    const holder = mount(root, new T.Group())
    box(holder, p.ivory, [0.192, 0.9, 0.185], [0, 0, 0], label, 'arm')
    box(holder, p.enamel, [0.175, 0.58, 0.2], [0, 0, 0], label + ' · 덮개', 'arm')
    for (const s of [-1, 1])
      box(holder, p.brass, [0.201, 0.042, 0.195], [0, 0.315 * s, 0], label + ' · 황동 띠', 'arm')
    const axis = cyl(root, p.ink, 0.018, 1, [0, 0, 0], label + ' · 중심축')
    const cover = sleeve(root, p, 0.18, 0.86, label + ' · 소매', i ? 'angle' : 'active')
    return { axis, holder, cover }
  })
  const pivots = bearings.map(() => dot(root, p.ink, 0.053, [0, 0, 0], '관절 중심'))
  const state = {
    held: false as boolean,
    palm: hand.group,
    forearm: bars[1].cover,
    root,
    ring,
    read: () => stats,
    reset() {
      cart = undefined
      last = ''
      heldOffset = 0
      lift = 0
      dropHeight = dropSpeed = 0
      carrier = ''
      mix = 1
      elapsed = 0
      closure = 0
      lastRequest = ''
      idle = ''
      pads = []
      for (const { cover } of bars) cover.identify()
      state.held = false
      stats = {}
    },
    trace: (part: string) => {
      const pad = pads.find((c) => part.startsWith(c.label))
      if (pad)
        return [
          part,
          'rig.fingerCurl',
          pad.hit ? '고리 맞닿음' : '고리까지 ' + ((pad.gap * 1000) / size).toFixed(1) + ' mm',
          '엄지 ' + stats['엄지 접촉'] + ' · 맞은편 ' + stats['맞은편 접촉'] + '개',
          stats.동작,
        ].join(' → ')
      if (part.includes('소매')) {
        const arm = part.startsWith('아래팔') ? 1 : 0
        const section = bars[arm].cover.sample()
        return [
          part,
          '단면 ' + section.row,
          arm ? 'skin.palette' : 'deform.muscle',
          section.radius.toFixed(3) + ' m',
        ].join(' → ')
      }
      return [
        part,
        'kinematics.reach · rig.ikFkBlend',
        '손목 목표 ' + stats['목표 거리'],
        '오차 ' + stats['손목 오차'],
        stats['최초 한계'],
      ].join(' → ')
    },
    step(input: Values, dt: number, show: Overlays) {
      const v = { ...defaults, ...input }
      const flying = Number.isFinite(v.ballY)
      const anchor = [v.wall, v.depth, v.x, v.arm, v.fk].join('/')
      const request = [v.grip, v.wall, v.depth, v.x, v.arm, v.fk, v.thumb].join('/')
      // The same arm is placed several times. Do not repeat FK and IK once the
      // controls, displayed markers, finger curl and lift have all settled.
      const signature = [
        request,
        v.pole,
        v.angle,
        v.mode,
        v.mix,
        v.spread,
        v.active,
        v.muscle,
        v.elbow,
        v.shoulder,
        show.surface,
        show.bones,
        show.contacts,
      ].join('/')
      if (!flying && signature === idle) return
      idle = ''
      if (lastRequest !== request) {
        elapsed = 0
        if (flying || carrier !== anchor) {
          lift = dropHeight = dropSpeed = closure = 0
          carrier = anchor
        } else if (state.held) {
          // Once the fingers separate, the loose ring falls to the peg under
          // gravity. The wrist returns at the actuator's independent speed.
          dropHeight = lift
          dropSpeed = 0
        }
        state.held = false
        lastRequest = request
      }
      if (!flying && dropHeight > 0 && dt > 0) {
        dropHeight = Math.max(0, dropHeight - dropSpeed * dt - 0.5 * 9.81 * dt * dt)
        dropSpeed += 9.81 * dt
      }
      if (!cart || length !== v.arm) {
        cart = frame(v.arm)
        length = v.arm
      }
      const goal: Vec3 = [v.x, 0.25 + v.wall / (flying ? size : 1), v.depth]
      const distance = Math.hypot(...goal)
      // At the screw stop the two links form a 45 degree interior angle.
      const upper = (v.arm + 0.05) / 2,
        lower = (v.arm - 0.05) / 2
      const stop = Math.sqrt(upper ** 2 + lower ** 2 - 2 * upper * lower * Math.cos(45 * rad))
      // A rear stop on the swivel keeps the wrist clear of the support column.
      // Clamp the requested point before evaluating the elbow stop so that the
      // same pose is obtained on both sides of the rear boundary.
      const constrained = V(...goal)
      const rear = constrained.x < -0.08
      if (rear) constrained.x = -0.08
      const folded = constrained.length() < stop
      const possible = !rear && !folded && distance <= v.arm + 1e-8
      const target = V(...goal)
        .multiplyScalar(size)
        .add(shoulder)
      const fixed = target.clone().add(V(0.42))
      if (!v.grip) state.held = false
      if (v.grip) elapsed += dt
      const release =
        v.grip && !possible && !folded && !rear ? Math.max(0, Math.min(0.16, (elapsed - 0.35) * 0.5)) : 0
      const headroom = Math.max(
        0,
        Math.sqrt(Math.max(0, v.arm ** 2 - goal[0] ** 2 - goal[2] ** 2)) - goal[1] - 0.002,
      )
      lift = approach(lift, state.held && v.grip && !flying ? Math.min(0.046, headroom) : 0, dt * 0.2)
      const pole = v.pole * rad
      if (folded) constrained.setLength(stop)
      else if (release > 0) constrained.setLength(distance - release)
      constrained.y += lift
      const direction = constrained.clone().normalize()
      const bend = V(-direction.y, direction.x, 0).normalize().applyAxisAngle(direction, pole)
      const limb = kinematics.twoBone(chain, bend.toArray())
      const desired: Vec3 = constrained.toArray()
      const solve = kinematics.reach(limb.keys, desired, limb.pole, 'clamp', cart)
      const wristClearance = (0.38 - shoulder.y) / size - upper * Math.sin(v.shoulder * rad)
      const maxFlex = v.shoulder * rad - Math.asin(Math.max(-1, wristClearance / lower))
      const flex = Math.min(maxFlex, v.elbow * rad)
      const manual = pose.layer(
        { shoulder: 1, elbow: 1 },
        pose.patchOf(cart.skeleton, {
          shoulder: { rotation: quat.fromAxisAngle(z, v.shoulder * rad) },
          elbow: { rotation: quat.fromAxisAngle(z, -flex) },
        }),
        1,
        cart,
      )
      mix = approach(mix, v.fk ? 0 : 1, dt * 4)
      const g = pose.forward(rig.ikFkBlend(mix, manual, { value: solve.value, rules: [] }).value)
      const base = transform.trs(shoulder.toArray(), quat.identity(), [size, size, size])
      const points = chain.map((k) => V(...transform.applyPoint(rig.space(base, pose.at(k, g)), zero)))
      const wrist = points[2],
        error =
          target
            .clone()
            .add(V(0, lift * size, 0))
            .distanceTo(wrist) / size
      const aim = V(1, 0, 0)
      hand.group.position.copy(wrist)
      hand.group.quaternion.setFromUnitVectors(
        aim,
        target
          .clone()
          .add(V(0.42, lift * size))
          .sub(wrist)
          .normalize(),
      )
      const y = 1.3 + v.wall
      const ready = flying ? Math.abs(v.ballY - y) <= 0.09 || state.held : true
      const inReach = possible && (error < 0.003 || (state.held && mix === 1))
      closure = approach(closure, v.grip && inReach && ready ? 1 : 0, flying ? 1 : dt * 5.5)
      const center = fixed.clone()
      center.y += (state.held ? lift : dropHeight) * size
      if (flying) {
        center.y = state.held ? y + heldOffset : v.ballY
        center.x += v.ballX ?? 0
      }
      const touch = hand.apply(closure, !!v.thumb, show, center)
      pads = touch.contacts
      if (!state.held && v.grip && touch.opposed && ready && inReach) {
        state.held = true
        heldOffset = center.y - y
      }
      if (!touch.opposed || !inReach) state.held = false
      if (
        !flying &&
        mix === (v.fk ? 0 : 1) &&
        ((!v.grip && closure === 0 && lift === 0 && dropHeight === 0) ||
          (v.grip && state.held && closure === 1 && lift === Math.min(0.046, headroom)))
      )
        idle = signature
      ring.position.copy(center)
      p.ivory.wireframe = show.surface
      p.orange.wireframe = show.surface
      mark.position.copy(target)
      mark.position.y += lift * size
      mark.visible = show.contacts
      rail.visible = carriage.visible = peg.visible = !flying
      liftWire.visible = bench && !flying
      between(liftWire, center.clone().add(V(0, -ringR, 0)), V(center.x, 0.22, center.z))
      rail.position.set(fixed.x, 0.2, -0.94)
      rail.scale.y = fixed.y
      carriage.position.set(fixed.x, fixed.y + ringR - wire - pegRadius, -0.94)
      between(peg, carriage.position, V(fixed.x, carriage.position.y, fixed.z + 0.13))
      bearings.forEach((part, i) => {
        part.position.copy(points[i])
        pivots[i].position.copy(points[i])
        pivots[i].visible = show.bones
      })
      const version = [v.angle, v.mix, v.spread].join('/')
      if (last !== version) {
        skin = sections(v.angle, v.mix, !!v.spread)
        last = version
      }
      bars.forEach(({ axis, holder, cover }, i) => {
        between(holder, points[i], points[i + 1])
        between(axis, points[i], points[i + 1])
        axis.visible = show.bones
        cover.holder.visible = bench
        holder.visible = !bench
        if (bench) {
          between(cover.holder, points[i], points[i + 1])
          cover.update(i ? skin[v.mode] : restingSection, v.muscle && !i ? v.active : 0, 0, show)
        }
      })
      stats = {
        동작: state.held
          ? '양쪽 접촉 · 잡음'
          : !possible
            ? v.grip && release
              ? '회수'
              : '도달 한계'
            : v.grip
              ? '접촉 대기'
              : '펴기',
        '목표 거리': (distance * 100).toFixed(1) + ' cm',
        '손목 오차': (error * 100).toFixed(1) + ' cm',
        '최초 한계':
          mix < 1 && flex < v.elbow * rad
            ? '받침 간섭'
            : rear
              ? '어깨 후방'
              : folded
                ? '팔꿈치 굽힘'
                : possible
                  ? mix < 1
                    ? '직접 각도'
                    : '없음'
                  : '팔 길이',
        '엄지 접촉': touch.thumb ? '예' : '아니요',
        '맞은편 접촉': touch.fingers,
        '접촉 방향': touch.opposed ? '서로 마주 봄' : '미성립',
        잡기: Number(state.held),
        '표시 배율': '3×',
      }
    },
  } satisfies Station & {
    held: boolean
    palm: T.Group
    ring: T.Mesh
    forearm: ReturnType<typeof sleeve>
  }
  let pads: ReturnType<typeof hand.apply>['contacts'] = []
  let cart: ReturnType<typeof frame> | undefined,
    length = 0,
    carrier = '',
    lastRequest = '',
    idle = '',
    last = '',
    skin = sections(0, 0.5),
    stats: Record<string, string | number> = {}
  let mix = 1,
    dropHeight = 0,
    dropSpeed = 0,
    closure = 0,
    elapsed = 0,
    lift = 0,
    heldOffset = 0
  return state
}

export const createBenchArm = () => buildArm(true)
export const reach: Device = {
  id: 'reach',
  number: '02',
  title: '손잡이 벽',
  instruction: '고리를 잡고 벽을 30 cm 올려 보세요. 팔을 늘려 다시 쥐세요.',
  controls: [
    { key: 'wall', label: '벽 올리기', min: -0.1, max: 0.4, step: 0.05, initial: 0, unit: 'm' },
    { key: 'grip', label: '쥐기', min: 0, max: 1, step: 1, initial: 0, options: ['펴기', '잡기'] },
    { key: 'arm', label: '팔 길이', min: 0.65, max: 0.8, step: 0.05, initial: 0.65, unit: 'm' },
    { key: 'x', label: '고리 거리', min: -0.2, max: 0.72, step: 0.02, initial: 0.4, unit: 'm' },
    { key: 'depth', label: '앞뒤', min: -0.2, max: 0.2, step: 0.02, initial: 0, unit: 'm' },
    { key: 'pole', label: '팔꿈치 방향', min: -70, max: 70, step: 2, initial: 18, unit: '°' },
    { key: 'thumb', label: '엄지 사용', min: 0, max: 1, step: 1, initial: 1, options: ['끄기', '켜기'] },
    { key: 'fk', label: '제어 방식', min: 0, max: 1, step: 1, initial: 0, options: ['IK', 'FK'] },
    { key: 'shoulder', label: '어깨 각도', min: 0, max: 110, step: 5, initial: 70, unit: '°' },
    { key: 'elbow', label: '팔꿈치 굽힘', min: 0, max: 110, step: 2, initial: 88, unit: '°' },
  ],
  create: () => buildArm(false),
}
