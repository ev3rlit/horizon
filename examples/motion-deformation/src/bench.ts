import * as T from 'three'
import { animalControls, createAnimal } from './creature'
import { createBenchArm } from './arm'
import { createCape, createBounce, type Transfer } from './force'
import { box, cyl, dot, mount, palette, hoop } from './arm-kit'
import { trigger } from './force-kit'
import type { Device, Values } from './types'

export const bench: Device = {
  id: 'bench',
  number: '07',
  title: '조립대',
  instruction: '몸과 받침, 부착물을 골라 한 동작을 만들어 보세요.',
  controls: [
    {
      key: 'kit',
      label: '조립',
      min: 0,
      max: 2,
      step: 1,
      initial: 0,
      options: ['운반대', '고리 잡기', '팔과 소매'],
    },
    {
      key: 'socket',
      label: '천 연결',
      min: 0,
      max: 2,
      step: 1,
      initial: 1,
      options: ['분리', '등', '꼬리'],
    },
    { key: 'stop', label: '제동 거리', min: 0.05, max: 0.65, initial: 0.1, step: 0.05, unit: 'm' },
    trigger('brake', '운반대 밀기', '멈추는 순간 발과 천을 살핍니다.'),
    { key: 'wind', label: '바람', min: -8, max: 8, step: 1, initial: 0, unit: 'm/s' },
    ...animalControls.map((c) => (c.key === 'legs' ? { ...c, initial: 6 } : c)),
    { key: 'wall', label: '고리 높이 조정', min: 0, max: 0.3, step: 0.05, initial: 0, unit: 'm' },
    { key: 'arm', label: '팔 길이', min: 0.65, max: 0.8, step: 0.05, initial: 0.75, unit: 'm' },
    {
      key: 'grip',
      label: '잡기',
      min: 0,
      max: 2,
      step: 1,
      initial: 0,
      options: ['풀기', '직접', '자동'],
    },
    trigger('release', '공 떨어뜨리기', '같은 높이에서 다시 시도합니다.'),
    { key: 'gravity', label: '중력', min: 0, max: 12, step: 0.01, initial: 9.81, unit: 'm/s²' },
    { key: 'tension', label: '막 장력', min: 50, max: 120, step: 5, initial: 100, unit: '%' },
    { key: 'angle', label: '손목 회전', min: 0, max: 150, step: 5, initial: 65, unit: '°' },
    { key: 'active', label: '힘주기', min: 0, max: 1, step: 0.05, initial: 0.85 },
    { key: 'muscle', label: '근육 보정', min: 0, max: 1, step: 1, initial: 1, options: ['끔', '켬'] },
    {
      key: 'mode',
      label: '스키닝',
      min: 0,
      max: 2,
      initial: 1,
      step: 1,
      options: ['LBS', 'DQS', 'Hybrid'],
    },
  ],
  create() {
    const root = new T.Group(),
      cart = mount(root, new T.Group()),
      p = palette()
    const animal = createAnimal(),
      cape = createCape(),
      arm = createBenchArm(),
      bounce = createBounce()
    const track = mount(root, new T.Group())
    // Visible sockets on the near edge can be selected without the inspector.
    const rail = mount(root, new T.Group(), [0, 0.06, 1.3])
    box(rail, p.dark, [2.4, 0.08, 0.42], [0, 0, 0], '부품 선반')
    const pieces = [0, 1, 2].map((slot) => {
      const base = mount(rail, new T.Group(), [(slot - 1) * 0.76, 0.055, 0])
      const name = ['받침', '고리', '소매'][slot]
      const rim = cyl(base, p.rim, 0.176, 0.04, [0, 0, 0], name, 'kit')
      const tile =
        slot === 0
          ? box(base, p.enamel, [0.26, 0.09, 0.22], [0, 0.07, 0], name, 'kit')
          : slot === 1
            ? hoop(base, p.brass, 0.115, [0, 0.14, 0], name, 'kit', 0.022)
            : cyl(base, p.enamel, 0.078, 0.21, [0, 0.11, 0], name, 'kit')
      for (const piece of [rim, tile]) piece.userData.choice = slot
      return rim
    })
    const snapPoint = dot(animal.back, p.brass, 0.056, [0, 0, 0], '천 연결 홈', 'socket')
    const tip = dot(animal.tip, p.orange, 0.055, [0, 0, 0], '꼬리 고정홈', 'socket')
    tip.userData.choice = 2
    snapPoint.userData.choice = 1
    for (const z of [-0.71, 0.71])
      box(track, p.brass, [4.6, 0.07, 0.08], [0, 0.04, z], '주행 레일', 'stop')
    box(cart, p.enamel, [2.72, 0.16, 1.9], [0, 0.18, 0], '이동판', 'brake')
    for (const x of [-1.08, 1.08])
      for (const z of [-0.8, 0.8]) {
        cyl(cart, p.rubber, 0.13, 0.15, [x, 0.13, z], '롤러', 'stop').rotation.x = Math.PI / 2
      }
    cart.add(animal.root)
    animal.root.position.y = 0.26
    animal.back.add(cape.root)
    root.add(arm.root)
    const flight = mount(root, new T.Group())
    const ball = dot(flight, p.orange, 0.124, [0.48, 0, 0], '낙하구', 'release')
    cyl(flight, p.brass, 0.74, 0.15, [0.48, 0.1, 0], '탄성막 고정부', 'tension')
    const net = cyl(flight, p.dark, 0.7, 0.055, [0.48, 0.21, 0], '탄성막', 'tension')
    let elapsed = 0,
      active = false,
      prev: Values = {},
      v: Values = {},
      owns = false,
      socket = 1,
      velocity = 0,
      lean = 0
    function reset() {
      elapsed = 0
      active = false
      velocity = 0
      lean = 0
      prev = {}
      animal.reset()
      arm.reset()
      cape.reset()
      if (!owns) bounce.reset()
    }
    return {
      root,
      reset,
      receive(state: Transfer) {
        if (!owns) {
          bounce.setState(state)
          owns = true
          arm.reset()
        }
      },
      send() {
        if (!owns) return
        owns = false
        const data = bounce.state()
        bounce.reset()
        arm.reset()
        return data
      },
      step(input, dt, show) {
        v = input
        const animalMode = v.kit === 0,
          fly = v.kit === 1
        pieces.forEach((rim, i) => {
          rim.material = i === v.kit ? p.orange : p.rim
        })
        cart.visible = track.visible = animalMode
        arm.root.visible = !animalMode
        flight.visible = fly
        if (v.kit !== prev.kit) arm.reset()
        if (v.release > (prev.release ?? 0)) {
          bounce.release()
          arm.reset()
        }
        if (v.brake > (prev.brake ?? 0)) {
          active = true
          elapsed = 0
          velocity = 0
        }
        if (animalMode) {
          // Integrate constant deceleration over the requested stopping distance.
          const speed = 1.35,
            start = 0.8,
            run = start / speed,
            stop = (2 * v.stop) / speed
          elapsed += dt
          const coast = Math.min(stop, Math.max(0, elapsed - run))
          const next = active ? speed * (1 - coast / stop) : 0
          cart.position.x = active
            ? -0.78 + Math.min(start, elapsed * speed) + speed * coast * (1 - (0.5 * coast) / stop)
            : 0
          const accel = dt ? (next - velocity) / dt : 0
          lean += (T.MathUtils.clamp(-accel * 0.18, -0.45, 1) - lean) * (1 - Math.exp(-dt * 13))
          velocity = next
          animal.update(
            { ...v, lean, crouch: Math.abs(lean) * 0.42, slide: lean > 0.27 ? 0.5 : 0, support: 1 },
            dt,
            show,
          )
          socket = v.socket
          snapPoint.visible = show.contacts || !socket
          tip.visible = !!v.tail && (show.contacts || socket !== 2)
          cape.root.visible = socket > 0
          const anchor = socket === 2 ? animal.tip : animal.back
          if (cape.root.parent !== anchor) anchor.add(cape.root)
          cape.root.rotation.y = Math.PI / 2
          if (socket) cape.step(dt, v.wind, accel)
        }
        if (fly || owns) bounce.step(dt, v.gravity, v.tension, 20)
        if (!animalMode) {
          const ballY = 0.21 + 0.3 + bounce.height
          const grip = fly
            ? Number(
                !!v.grip &&
                  (arm.held || (v.grip === 2 ? !bounce.held && bounce.speed > 0 : prev.grip !== 1)),
              )
            : Number(!!v.grip)
          arm.step({ ...v, grip, ...(fly ? { ballY, ballX: bounce.x } : {}) }, dt, show)
          if (fly && arm.held && !bounce.held) {
            bounce.setState({ height: bounce.height, speed: 0, x: bounce.x, spin: bounce.spin })
            bounce.catch()
          } else if (fly && bounce.held && prev.grip && !v.grip) bounce.release(bounce.height)
          ball.position.x = 0.48 + bounce.x
          ball.rotation.z = bounce.spin
          ball.position.y = (arm.held ? arm.ring.position.y : ballY) - 0.17
          net.position.y = 0.21 + bounce.displacement
        }
        prev = { ...v }
      },
      read(): Record<string, string | number> {
        const payload = owns ? '05A에서 가져옴' : '기본 부품'
        return v.kit === 0
          ? {
              '받침 위치': cart.position.x.toFixed(2) + ' m',
              속도: velocity.toFixed(2) + ' m/s',
              '천 부착': ['없음', '등', '꼬리'][socket],
              '천 끝 변위': socket ? (100 * cape.tipDeflection()).toFixed(1) + ' cm' : '분리',
              ...animal.read(),
            }
          : {
              ...arm.read(),
              공: payload,
              '공 속도': bounce.speed.toFixed(2) + ' m/s',
              '중심 처짐': bounce.displacement.toFixed(3) + ' m',
            }
      },
      trace(part) {
        return v.kit === 0
          ? animal.trace(part) + ' → 받침 속도 → 부착점 → 천'
          : (arm.trace?.(part) ?? part)
      },
    }
  },
}
export function visibleControls(values: Values, key: string) {
  if (key === 'kit') return true
  if (values.kit === 0)
    return ['socket', 'stop', 'brake', 'wind', 'legs', 'length', 'tail', 'spine', 'muscle'].includes(key)
  return (
    values.kit === 1
      ? ['wall', 'arm', 'grip', 'release', 'gravity', 'tension']
      : ['wall', 'arm', 'grip', 'angle', 'active', 'muscle', 'mode']
  ).includes(key)
}
