import * as T from 'three'
import { box, cyl, dot, line, mesh, mount, palette, V, between, stand, pickIndex } from './arm-kit'
import { sections, sleeve } from './arm-shape'
import type { Device } from './types'
import { createStride } from './creature-motion'

/** A bed of damped springs. The indenter's footprint follows the local mass displacement.
 * Regions left behind by lateral travel recover independently. */
function pressureBed() {
  const columns = 48,
    rows = 32,
    width = 2.02,
    depth = 1.34
  const surface = new T.PlaneGeometry(width, depth, columns, rows)
  surface.rotateX(-Math.PI / 2)
  const coords = surface.getAttribute('position')
  const position = new Float64Array(coords.count),
    velocity = new Float64Array(coords.count)
  const yarns: number[] = []
  for (let i = 0; i < coords.count; i++) {
    const warp = (i % (columns + 1)) % 4,
      weft = Math.floor(i / (columns + 1)) % 4
    yarns.push(...new T.Color(warp && weft ? 0x218078 : 0xa3d9b7).toArray())
  }
  surface.setAttribute('color', new T.Float32BufferAttribute(yarns, 3))
  const refresh = () => {
    for (let i = 0; i < position.length; i++) coords.setY(i, position[i])
    coords.needsUpdate = true
    surface.computeVertexNormals()
    surface.computeBoundingSphere()
  }
  let peak = 0,
    ridge = 0,
    rebound = 0,
    moving = false,
    contactIndex = (rows / 2) * (columns + 1) + columns / 2,
    travel = 0
  return {
    surface,
    getPoint: (i: number) => V().fromBufferAttribute(coords, i),
    reset() {
      peak = 0
      ridge = 0
      rebound = 0
      travel = 0
      moving = false
      contactIndex = (rows / 2) * (columns + 1) + columns / 2
      position.fill(0)
      velocity.fill(0)
      refresh()
    },
    solve(x: number, load: number, k: number, damping: number, h: number) {
      const center = Math.round((x / width + 0.5) * columns) + (rows / 2) * (columns + 1)
      let nearest = -Infinity,
        still = !moving
      if (h > 0 && (load !== 0 || moving)) {
        still = true
        ridge = 0
        for (let i = 0; i < position.length; i++) {
          const dx = coords.getX(i) - x,
            dz = coords.getZ(i)
          // Clamp the sewn boundary, including when the indenter approaches
          // either rail. The edge is anchored to the frame, not a free particle.
          if (
            i < columns + 1 ||
            i >= rows * (columns + 1) ||
            i % (columns + 1) === 0 ||
            i % (columns + 1) === columns
          )
            continue
          const q = (dx * dx + dz * dz) / 0.085
          const w = Math.exp(-q) * (1 - q)
          velocity[i] -= h * (load * w + position[i] * k + damping * velocity[i])
          position[i] += h * velocity[i]
          if (position[i] < -0.51) {
            position[i] = -0.51
            velocity[i] = 0
          }
          const r2 = dx * dx + dz * dz
          if (r2 < 0.26 ** 2) {
            // The first contact need not sit directly below the tool's axis.
            const height = position[i] + Math.sqrt(0.26 ** 2 - r2)
            if (height > nearest) {
              nearest = height
              contactIndex = i
            }
          }
          ridge = Math.max(ridge, position[i])
          if (Math.abs(velocity[i]) > 0.0001 || Math.abs(position[i]) > 0.0001) still = false
        }
        if (!load && still) {
          position.fill(0)
          velocity.fill(0)
          travel = 0
        } else travel = 0.26 - nearest
        moving = !still
        peak = Math.max(peak, -position[center])
        if (!load) rebound = Math.max(rebound, position[center])
        refresh()
      }
      return { peak, ridge, rebound, travel, center: position[center], still, contactIndex }
    },
  }
}

export const press: Device = {
  id: 'press',
  number: '04',
  title: '압력대',
  instruction: '누름쇠를 끌고 놓으세요. 힘을 고정한 뒤 강성과 감쇠를 바꿔 보세요.',
  controls: [
    {
      key: 'push',
      label: '같은 힘으로 누르기',
      min: 0,
      max: 1000000,
      initial: 0,
      step: 1,
      action: true,
    },
    { key: 'force', label: '누르는 힘', unit: 'N', min: 0, max: 65, initial: 0, step: 5 },
    { key: 'offset', label: '접촉 위치', unit: 'm', min: -0.55, max: 0.55, initial: 0, step: 0.05 },
    { key: 'stiffness', label: '강성', min: 160, max: 400, initial: 260, step: 20, unit: 'N/m' },
    { key: 'damping', label: '감쇠', min: 6, max: 36, initial: 12, step: 2, unit: 'Ns/m' },
    { key: 'active', label: '근육 활성', min: 0, max: 1, initial: 0.75, step: 0.05 },
    {
      key: 'muscle',
      label: '근육 보정',
      min: 0,
      max: 1,
      initial: 1,
      step: 1,
      options: ['끄기', '켜기'],
    },
    {
      key: 'tissue',
      label: '후속 흔들림',
      min: 0,
      max: 1,
      initial: 1,
      step: 1,
      options: ['끄기', '켜기'],
    },
    { key: 'thigh', label: '대상', min: 0, max: 1, initial: 0, step: 1, options: ['팔', '허벅지'] },
  ],
  create() {
    const root = new T.Group(),
      p = palette()
    stand(root, p, 4.18)
    const pad = mount(root, new T.Group(), [-0.96, 0.94, 0])
    box(pad, p.dark, [2.03, 0.18, 1.37], [0, -0.62, 0], '압력대')
    for (const sign of [-1, 1]) {
      box(pad, p.rubber, [2.005, 0.485, 0.065], [0, -0.303, 0.62 * sign], '쿠션')
      box(pad, p.rubber, [0.045, 0.485, 1.2], [0.979 * sign, -0.303, 0], '쿠션')
    }
    const bed = pressureBed()
    const rubber = new T.MeshStandardMaterial({ roughness: 0.8, vertexColors: true, side: T.DoubleSide })
    const sheet = mesh(pad, bed.surface, rubber, '격자 패드', [0, 0, 0], 'force')
    const selected = dot(pad, p.ink, 0.024, [0, 0, 0], '선택한 패드 점')
    selected.raycast = () => {}
    selected.visible = false
    let vertex: number | undefined
    sheet.userData.pickPart = (hit: T.Intersection) => {
      vertex = pickIndex(hit)
      selected.visible = vertex !== undefined
      if (vertex === undefined) return sheet.name
      selected.position.copy(bed.getPoint(vertex))
      return sheet.name + ' · 원본점 ' + vertex
    }
    for (const s of [-1, 1]) {
      box(pad, p.enamel, [0.087, 1.93, 0.1], [s * 0.91, 0.25, -0.58], '수직 프레임')
      box(pad, p.brass, [0.073, 0.082, 0.073], [s * 0.91, 1.24, -0.58], '프레임 캡')
      const edge = box(pad, p.enamel, [2.02, 0.117, 0.044], [0, -0.063, s * 0.66], '쿠션 테두리')
      edge.scale.z = 1.25
    }
    box(pad, p.dark, [2.02, 0.102, 0.12], [0, 1.14, -0.58], '누름쇠 레일', 'offset')
    const sled = mount(pad, new T.Group())
    box(sled, p.ivory, [0.24, 0.18, 0.76], [0, 1.14, -0.27], '가로 손잡이', 'offset')
    cyl(sled, p.dark, 0.105, 0.28, [0, 0.96, 0], '실린더', 'offset')
    const stem = cyl(sled, p.rim, 0.063, 1, [0, 0, 0], '누름쇠 축', 'force')
    const tool = dot(sled, p.orange, 0.26, [0, 0.26, 0], '누름쇠', 'offset')
    const contact = dot(pad, p.mark, 0.034, [0, 0, 0], '패드 접점')
    contact.raycast = () => {}
    const rack = mount(root, new T.Group(), [0.99, 0.24, 0])
    const muscle = sleeve(rack, p, 0.212, 0.81, '근육 · 부착점 사이', 'active')
    const a = V(-0.48, 0.16),
      b = V(0.1, 1.26),
      c = V(0.65, 0.79)
    const link = between(cyl(rack, p.ivory, 0.114, 1, [0, 0, 0], '아래팔', 'thigh'), b, c)
    const tendon = line(rack, p.rubber, 0.019, c, V(0.66, 0), '고정 줄')
    const anchors = [a, b, c].map((position, i) => {
      const joint = dot(
        rack,
        i === 1 ? p.orange : p.enamel,
        0.148,
        position.toArray(),
        '부착 관절',
        'active',
      )
      const marker = dot(rack, p.ink, 0.045, position.toArray(), '골격')
      return { marker, joint }
    })
    const bracket = box(rack, p.dark, [0.3, 0.5, 0.36], [-0.48, 0.21, 0], '지지대')
    const ropes = line(rack, p.ink, 0.016, a, b, '근육 섬유')
    const tap = dot(rack, p.brass, 0.094, [0.66, 0.052, 0], '줄 고정구')
    const sample = sections(0, 0)[0]
    const limb = createStride()
    const paw = dot(rack, p.enamel, 0.147, [0, 0, 0], '뒷발', 'thigh')
    paw.scale.set(1.35, 0.62, 1)
    let result: Record<string, string | number> = {},
      tick = 0,
      pulse = 0,
      command = 0,
      jiggle = 0,
      speed = 0,
      previous = 0,
      quiet = 0
    return {
      root,
      reset() {
        vertex = undefined
        selected.visible = false
        muscle.identify()
        limb.reset()
        bed.reset()
        tick = 0
        pulse = 0
        command = 0
        jiggle = 0
        speed = 0
        previous = 0
        quiet = 0
        result = {}
      },
      read: () =>
        vertex !== undefined
          ? { ...result, '선택한 점': vertex, '점 변위': (100 * selected.position.y).toFixed(2) + ' cm' }
          : result,
      trace: (name) => {
        if (name.includes('근육') || name.includes('관절') || name.includes('아래팔')) {
          const point = muscle.sample()
          return [
            name,
            'muscle.activate → deform.muscle → deform.tissue',
            '단면 ' + point.row,
            '기준 ' + (point.rest * 100 * muscle.holder.scale.x).toFixed(1) + ' cm',
            '현재 ' + result['근육 반경'],
            '조직 ' + result['조직 변위'],
          ].join(' → ')
        }
        if (name.startsWith('격자 패드') && vertex !== undefined)
          return [
            name,
            '패드 [' + Math.floor(vertex / 49) + ', ' + (vertex % 49) + ']',
            result['하중'],
            '변위 ' + (selected.position.y * 100).toFixed(2) + ' cm',
          ].join(' → ')
        return name + ' → 힘과 감쇠 → 격자점 변위 ' + result['눌림']
      },
      step(v, dt, show) {
        if (command !== v.push) {
          command = v.push
          pulse = 42
          tick = 0
          bed.reset()
          limb.reset()
          previous = speed = jiggle = 0
          quiet = 0
        }
        const load = pulse > 0 ? 50 : v.force
        const r = bed.solve(v.offset, load, v.stiffness, v.damping, dt)
        if (dt > 0) {
          if (pulse > 0) pulse--
          tick++
          if (previous > 0 && load === 0) {
            tick = 0
            speed += previous * 0.1
          }
          if (load > 0) quiet = 0
          else if (r.still && !quiet && previous === 0 && r.peak > 0) quiet = tick
          previous = load
          speed -= dt * (125 * jiggle + 9 * speed)
          jiggle += speed * dt
          if (Math.abs(jiggle) < 0.0001 && Math.abs(speed) < 0.001) {
            jiggle = 0
            speed = 0
          }
        }
        rubber.wireframe = show.surface
        sled.position.x = v.offset
        tool.position.y = 0.26 - r.travel + (load > 0 ? 0 : 0.17)
        between(stem, V(0, tool.position.y, 0), V(0, 1, 0))
        contact.visible = show.contacts && load > 0
        contact.position.copy(bed.getPoint(r.contactIndex))
        if (vertex !== undefined) selected.position.copy(bed.getPoint(vertex))
        ropes.visible = show.bones
        anchors.forEach(({ marker }) => (marker.visible = show.contacts || show.bones))
        const hind = v.thigh
          ? limb.update({ crouch: Math.min(1, Math.max(0, -2 * r.center)) }, dt).feet[2]
          : undefined
        const display = (q: readonly number[]) =>
          V((q[0] + 0.5) * 2.25, q[1] * 2.25, (q[2] - 0.23) * 2.25)
        const upper = hind ? display(hind.hip) : a,
          knee = hind ? display(hind.knee) : b,
          foot = hind ? display(hind.ankle) : c
        paw.visible = !!hind
        if (hind) paw.position.copy(display(hind.paw)).add(V(0.05, 0.069))
        const pose = [upper, knee, foot]
        anchors.forEach(({ marker, joint }, i) => {
          marker.position.copy(pose[i])
          joint.position.copy(pose[i])
        })
        between(link, knee, foot)
        between(ropes, upper, knee)
        between(muscle.holder, upper, knee)
        muscle.holder.scale.x = muscle.holder.scale.z = v.thigh ? 1.28 : 1
        bracket.visible = tendon.visible = tap.visible = !v.thigh
        const wobble = v.tissue ? jiggle : 0
        const radius = muscle.update(sample, v.muscle ? v.active : 0, wobble, show)
        result = {
          하중: load + ' N',
          눌림: (-100 * r.center).toFixed(1) + ' cm',
          '최대 깊이': (100 * r.peak).toFixed(1) + ' cm',
          융기: (100 * r.ridge).toFixed(1) + ' cm',
          '첫 반동': (100 * r.rebound).toFixed(1) + ' cm',
          회복: quiet ? (quiet / 60).toFixed(2) + ' s' : '—',
          '근육 반경': (100 * radius * muscle.holder.scale.x).toFixed(1) + ' cm',
          '조직 변위': (21.2 * wobble * muscle.holder.scale.z).toFixed(2) + ' cm',
        }
      },
    }
  },
}
