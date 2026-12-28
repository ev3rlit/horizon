/** Axisymmetric sleeves: solve one meridian of skin weights and revolve it about Y. */
import * as T from 'three'
import { geometry } from 'everlight-engine/geometry'
import { skeleton } from '@everlight/articulation'
import { rig } from '@everlight/rigging'
import { pose } from '@everlight/pose'
import { skin } from '@everlight/skinning'
import { deform, muscle, tissue } from '@everlight/tissue'
import {
  box,
  cyl,
  dot,
  mesh,
  mount,
  overlay,
  palette,
  rad,
  stand,
  type Palette,
  pickIndex,
} from './arm-kit'
import type { Device, Overlays, Station, Values } from './types'

const rows = 24,
  sides = 48,
  mid = rows / 2
const meridian = geometry.create({
  key: 'sleeve',
  positions: Array.from({ length: rows + 1 }, (_, i) => [1, i / rows, 0]),
})
const levels = meridian.pointKeys.map((_, i) => i / rows)
const joints = ['cuff', 'mid', 'end']
const chain = skeleton.define(
  'sleeve',
  joints.map((key, i) => skeleton.joint(key, i ? joints[i - 1] : null)),
)
const base = pose.rest(chain)
const channel = rig.channel(rig.parameter('turn', [0, Math.PI], 'rad'), 'tick')
const control = rig.define(chain, { channels: [channel], ports: ['turn'] })
const methods = ['LBS', 'DQS', '혼합']
const calls = ['skin.linearBlend', 'skin.dualQuaternion', 'skin.hybrid']
const bind = [false, true].map((spread) => {
  const turns = rig.twistDistribution(
    channel,
    [0, 1, 0],
    spread ? { mid: 0.5, end: 0.5 } : { end: 1 },
    control,
  )
  const binding = skin.bind(
    meridian,
    joints,
    meridian.pointKeys.flatMap((vertexKey, i) => {
      const t = i / rows
      const weights = spread
        ? [Math.max(1 - 2 * t, 0), 1 - Math.abs(2 * t - 1), Math.max(2 * t - 1, 0)]
        : [1 - t, 0, t]
      return weights
        .map((weight, j) => ({ vertexKey, weight, jointKey: joints[j] }))
        .filter((w) => w.weight > 0)
    }),
  )
  return { binding, turns }
})
/** Apply the same bone palette to all three methods. Angles here are in degrees. */
export function sections(angle: number, mix: number, spread = false) {
  const { binding, turns } = bind[Number(spread)]
  const driven = rig.evaluate({ turn: { value: angle * rad, unit: 'rad', clock: 'tick' } }, base, turns)
  const palette = skin.palette(binding, pose.forward(driven.value).globals)
  const lbs = skin.linearBlend(palette, binding, meridian)
  const dqs = skin.dualQuaternion(palette, binding, meridian)
  return [
    lbs,
    dqs,
    skin.hybrid(
      levels.map(() => mix),
      lbs,
      dqs,
    ),
  ]
}

const biceps = muscle.attach(
  { joint: 'upper', local: [0, 0, 0] },
  { joint: 'elbow', local: [0, 0, 0] },
  muscle.define('flexor', 1, [1, 0.82]),
)
const peak = muscle.bulge(0.45, Math.PI, biceps) - 1
const profile = levels.map((t) => Math.sin(Math.PI * t) ** 1.6)
const reference = [
  [0, 0, 0],
  [3, 0, 0],
  [0, 3, 0],
  [0, 0, 3],
]
const support = tissue.define([[0, 1, 2, 3]], reference, { density: 1, modulus: 20, bulk: 40 })
const embedded = tissue.bind(
  meridian,
  support,
  levels.map((t) => ({ cell: 0, weights: [(2 - t) / 3, 1 / 3, t / 3, 0] })),
)
/** Derive radial and transverse offsets before rotating a sleeved limb. */
function response(strength: number, wobble: number) {
  const activation = muscle.activate(strength, biceps)
  const flex = deform.muscle(
    activation,
    { key: 'flexor', geometry: meridian, offsets: profile.map((f) => [peak * f, 0, 0]), maximum: peak },
    meridian,
  )
  const tissueShift = deform.tissue(
    [reference[0], [3, 0, wobble * 3], reference[2], reference[3]],
    embedded,
    flex,
  )
  return tissueShift.positions
}

export function sleeve(root: T.Group, p: Palette, r: number, h: number, name: string, key: string) {
  const holder = mount(root, new T.Group())
  const geo = new T.BufferGeometry(),
    indices: number[] = [],
    colors: number[] = []
  const pos = new T.BufferAttribute(new Float32Array(sides * (rows + 1) * 3), 3)
  const ink = overlay(holder, p, r, h)
  const material = new T.MeshStandardMaterial({ roughness: 0.8, vertexColors: true })
  const pattern = [0x137572, 0xd1e5cb, 0xffb951, 0xffecca, 0x194b4c].map((x) => new T.Color(x))
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i < sides; i++) {
      const n = j * sides + i,
        next = j * sides + ((i + 1) % sides)
      if (j < rows) indices.push(n, n + sides, next, next, n + sides, next + sides)
      const tint =
        Math.abs(j - mid) < 1
          ? 2
          : Math.abs(j - mid) === 1
            ? 3
            : j === 2 || j === rows - 2
              ? 4
              : i % 8 < 2
                ? 1
                : 0
      colors.push(...pattern[tint].toArray())
    }
  geo.setAttribute('position', pos)
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  const shell = mesh(holder, geo, material, name, [0, 0, 0], key)
  let selected: number | undefined
  let markers = false
  function identify(index?: number) {
    selected = index
    const i = selected ?? mid * sides
    ink.point.name = selected === undefined ? '선택한 중앙점' : name + ' · 원본점 ' + i
    ink.point.visible = markers || selected !== undefined
    ink.point.position.fromBufferAttribute(pos, i)
    ink.loop.position.y = pos.getY(i)
  }
  shell.userData.pickPart = (hit: T.Intersection) => {
    const i = pickIndex(hit)
    if (i === undefined) return name
    identify(i)
    return ink.point.name
  }
  // Measure the strip actually sent to the renderer. Integrate all polygon
  // edges instead of assuming a circular cross section after deformation.
  function sample(index = selected ?? mid * sides) {
    const row = Math.floor(index / sides)
    const first = row * sides
    let perimeter = 0,
      area = 0,
      cx = 0,
      cz = 0
    for (let k = 0; k < sides; k++) {
      const i = first + k,
        j = first + ((k + 1) % sides)
      const x = pos.getX(i),
        z = pos.getZ(i),
        nx = pos.getX(j),
        nz = pos.getZ(j)
      perimeter += Math.hypot(nx - x, nz - z)
      area += x * nz - nx * z
      cx += x
      cz += z
    }
    cx /= sides
    cz /= sides
    const radial = Math.hypot(pos.getX(index) - cx, pos.getZ(index) - cz)
    return {
      index,
      row,
      position: ink.point.position.clone().fromBufferAttribute(pos, index),
      radius: radial,
      rest: r,
      ratio: radial / r,
      perimeter,
      area: Math.abs(area) / 2,
    }
  }
  let previous: ReturnType<typeof sections>[number] | undefined,
    previousStrength = 0,
    previousWobble = 0,
    radius = r
  function update(
    section: ReturnType<typeof sections>[number],
    strength: number,
    wobble: number,
    show: Overlays,
  ) {
    ink.axis.visible = show.bones
    markers = show.contacts || show.surface
    ink.point.visible = markers || selected !== undefined
    ink.loop.visible = show.surface
    material.wireframe = show.surface
    if (section === previous && previousStrength === strength && previousWobble === wobble) return radius
    previous = section
    previousStrength = strength
    previousWobble = wobble
    const points = section.positions
    const offset = strength || wobble ? response(strength, wobble) : meridian.positions
    for (let j = 0; j <= rows; j++) {
      const [x, y, z] = points[j],
        gain = r * offset[j][0],
        lag = offset[j][2] * profile[j] * r
      for (let i = 0; i < sides; i++) {
        const theta = (i * Math.PI * 2) / sides,
          c = Math.cos(theta),
          s = Math.sin(theta)
        pos.setXYZ(j * sides + i, (x * c - z * s) * gain, (y - 0.5) * h, (z * c + x * s) * gain + lag)
      }
    }
    // Opposite points cancel late tissue translation. A wobble alone must not
    // be mistaken for a change in the muscle radius.
    const a = mid * sides,
      b = a + sides / 2
    radius = 0.5 * Math.hypot(pos.getX(a) - pos.getX(b), pos.getZ(a) - pos.getZ(b))
    identify(selected)
    pos.needsUpdate = true
    geo.computeVertexNormals()
    geo.computeBoundingSphere()
    return radius
  }
  return { holder, shell, update, identify, sample }
}

export const twisting = (factory: () => Station & { forearm: ReturnType<typeof sleeve> }): Device => ({
  id: 'twist',
  number: '03',
  title: '비틀림 축',
  instruction: '소매를 클릭해 같은 점을 표시하고 축을 돌려 굵기를 비교하세요.',
  controls: [
    { key: 'angle', label: '손목 회전', min: 0, max: 150, step: 5, unit: '°', initial: 90 },
    { key: 'mix', label: 'DQS 비중', min: 0, max: 1, step: 0.05, initial: 0.5 },
    {
      key: 'spread',
      label: '회전 분배',
      min: 0,
      max: 1,
      step: 1,
      options: ['끝 관절', '두 마디'],
      initial: 0,
    },
    {
      key: 'sleeve',
      label: '대상',
      min: 0,
      max: 2,
      step: 1,
      options: ['소매 세 개', '관절 팔', '소매 한 개'],
      initial: 0,
    },
    { key: 'mode', label: '스키닝 방식', min: 0, max: 2, step: 1, initial: 0, options: methods },
  ],
  create: () => {
    const root = new T.Group(),
      p = palette()
    const rack = mount(root, new T.Group())
    stand(rack, p, 4.1)
    const rigs = methods.map((method, index) => {
      const stand = mount(rack, new T.Group(), [(index - 1) * 1.29, 1.26, 0])
      const cloth = sleeve(stand, p, 0.374, 1.52, method + ' · 중앙 띠', 'angle')
      for (const sign of [-1, 1]) {
        cyl(stand, p.dark, 0.415, 0.14, [0, sign * 0.828, 0], method + ' · 척', 'angle')
        cyl(stand, p.brass, 0.426, 0.025, [0, sign * 0.768, 0], method + ' · 황동 링', 'angle')
        cyl(stand, p.enamel, 0.31, 0.14, [0, sign * 0.95, 0], method + ' · 축', 'angle')
      }
      const wheel = mount(stand, new T.Group(), [0, 1.04, 0])
      box(wheel, p.ivory, [0.98, 0.065, 0.105], [0, 0, 0], method + ' · 손잡이', 'angle')
      dot(wheel, p.orange, 0.105, [0.459, 0, 0], method + ' · 회전 손잡이', 'angle')
      for (let i = 0; i <= index; i++)
        box(
          stand,
          p.brass,
          [0.047, 0.064, 0.035],
          [(i - index / 2) * 0.09, -0.82, 0.418],
          method + ' · 순서',
        )
      return { cloth, wheel, shaft: stand }
    })
    const arm = mount(root, new T.Group())
    const single = factory()
    single.root.traverse((part) => {
      if (part.userData.control) part.userData.control = 'angle'
    })
    arm.add(single.root)
    const strips = [...rigs.map((r) => r.cloth), single.forearm]
    let selection: { index: number; method: number } | undefined
    let mode = 0,
      onArm = false,
      solo = false,
      angle = 0,
      blend = 0
    const selectedMethod = () => (onArm || solo ? mode : (selection?.method ?? mode))
    const current = () => (onArm ? single.forearm : rigs[selectedMethod()].cloth)
    const weightText = (row: number) => {
      const point = meridian.pointKeys[row]
      return bind[Number(spread)].binding.rows
        .filter((w) => w.vertexKey === point)
        .map((w) => w.jointKey + ' ' + Number((100 * w.weight).toFixed(1)) + '%')
        .join(' · ')
    }
    strips.forEach((s, method) => {
      s.shell.userData.pickPart = (hit: T.Intersection) => {
        const index = pickIndex(hit)
        if (index === undefined) return s.shell.name
        selection = { index, method: method === rigs.length ? mode : method }
        for (const strip of strips) strip.identify(index)
        return s.shell.name + ' · 원본점 ' + index
      }
    })
    let stats: Record<string, string> = {}
    let data = sections(0, 0.5),
      last = '',
      spread = false
    return {
      root,
      reset() {
        last = ''
        selection = undefined
        for (const strip of strips) strip.identify()
        single.reset()
      },
      read: () => {
        const s = current().sample()
        const point: Record<string, string | number> = selection
          ? {
              원본점: s.index,
              '관절 영향': weightText(s.row),
              '점 반경비 · L / D / 혼합': rigs
                .map((r) => r.cloth.sample(s.index).ratio.toFixed(3))
                .join(' / '),
            }
          : {}
        return {
          ...stats,
          ...point,
          '선택 단면': methods[selectedMethod()],
          '선택 둘레': s.perimeter.toFixed(3) + ' m',
          '선택 면적': s.area.toFixed(3) + ' m²',
        }
      },
      trace: (name) => {
        if (onArm && !name.includes('소매') && !name.includes('원본점') && name !== '비틀림 축')
          return single.trace?.(name) ?? name
        if (onArm && name.startsWith('위팔')) return single.trace?.(name) ?? name
        const s = current().sample()
        const method = selectedMethod()
        return [
          name,
          meridian.key + '[' + s.row + '] · 둘레 번호 ' + (s.index % sides),
          weightText(s.row),
          'skin.palette · ' + angle + '°',
          calls[method] + (method === 2 ? ' ' + Math.round(100 * blend) + '%' : ''),
          '축에서 ' + s.rest.toFixed(3) + ' → ' + s.radius.toFixed(3) + ' m',
        ].join(' → ')
      },
      step(v, dt, show) {
        spread = !!v.spread
        mode = v.mode
        angle = v.angle
        blend = v.mix
        onArm = v.sleeve === 1
        solo = v.sleeve === 2
        const input = [v.angle, v.mix, v.spread].join('/')
        if (last !== input) {
          data = sections(v.angle, v.mix, !!v.spread)
          last = input
        }
        rack.visible = !onArm
        arm.visible = onArm
        const ratio = rigs.map(({ cloth, wheel, shaft }, i) => {
          shaft.visible = !solo || i === mode
          shaft.position.x = solo ? 0 : (i - 1) * 1.29
          wheel.rotation.y = v.angle * rad
          return cloth.update(data[i], 0, 0, show) / 0.374
        })
        if (onArm) single.step({ ...v, grip: 1 } as Values, dt, show)
        stats = {
          ...Object.fromEntries(ratio.map((x, i) => [methods[i] + ' · 반경', x.toFixed(3)])),
          '중앙 영향': v.spread ? '중간 100%' : '시작 50% · 끝 50%',
        }
      },
    }
  },
})
