import { multiplyQuaternions, rotate } from '@everlight/rendering/host'
import { mat, obj, rot, beam, rng } from '../kit'
import type { Instance, Mesh, Vec3, Quaternion, Surface } from '../spec'
import { land, field, rocks, type Route } from './land'
import { type Journey, sites } from './travel'

export function materials(wet: boolean, style: boolean): Surface[] {
  return [
    {
      ...mat('soil', style ? '#ddffde' : wet ? '#a2b5be' : '#ffffff', wet ? 0.29 : 0.83),
      normalScale: 1.1,
    },
    { ...mat('sea', style ? '#3dc1bf' : '#576f78', 0.148, 0.03), program: 'current' },
    mat('foam', '#86d1d1', 0.33),
    mat('stone', '#707475', 0.83),
    mat('moss', '#cabd8e'),
    mat('pine', '#29362e'),
    mat('fir', '#414c38'),
    mat('smoke', '#1b2228', 0.75),
    mat('rubber', '#242527', 0.91),
    mat('glass', '#183540', 0.12, 0.48),
    mat('enamel', style ? '#ffa500' : '#c97930', wet ? 0.19 : 0.32, 0.32),
    mat('ivory', '#eee5ce', 0.44, 0.24),
    mat('steel', '#7f8e92', 0.33, 0.72),
    mat('stripe', '#ffc454'),
    mat('ink', '#212b2e'),
    mat('signal', '#b71e0d', 0.24, 0.08, [1220, 48, 2]),
    mat('ready', '#41e0c4', 0.29, 0.3, [47, 720, 449]),
    mat('navy', '#3a5568'),
    mat('roof', style ? '#ff5636' : '#923327', wet ? 0.22 : 0.51, 0.15),
    mat('paint', style ? '#8cfff4' : '#566466', 0.62),
    mat('brick', '#8b4434'),
    mat('cloth', '#d4cfb1'),
    mat('wood', wet ? '#6a4328' : '#74685a', wet ? 0.29 : 0.74),
    mat('plank', wet ? '#805334' : '#847666', wet ? 0.25 : 0.78),
    mat('window', '#ffd088', 0.15, 0.12, [940, 613, 263]),
    mat('sleet', '#afcfe4', 0.18, 0.04, [66, 103, 116]),
  ]
}

export function water(route: Route): Mesh {
  const ford = route === 'ford'
  const width = ford ? 172 : 287,
    length = ford ? 42 : 238
  const columns = ford ? 490 : 212,
    rows = 120
  const positions = new Float32Array((columns + 1) * (rows + 1) * 3),
    normals = new Float32Array(positions.length),
    uvs = new Float32Array((columns + 1) * (rows + 1) * 2)
  const indices = new Uint32Array(6 * columns * rows),
    colors = new Float32Array((columns + 1) * (rows + 1) * 4)
  const ground = land(route).ground
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= columns; i++) {
      const x = width * (i / columns - 0.5),
        s = 62 + length * (j / rows - 0.5)
      const t = j * (columns + 1) + i
      const height = ford ? 0 : (field(x * 0.28, s * 0.55) - 0.5) * 0.105
      positions.set([x, height, -s], t * 3)
      normals.set([0, 1, 0], t * 3)
      uvs.set([x, s], t * 2)
      const depth = Math.max(0, -ground(x, s))
      const edge = Math.max(0, 1 - depth * 5.2)
      const l = (ford ? 0.81 : 0.37) + 0.25 * field(x * 0.22, s * 0.48)
      colors.set([0.66 * l + edge * 0.22, 0.9 * l, l, edge], t * 4)
      if (j < rows && i < columns)
        indices.set(
          [t, t + 1, t + columns + 2, t, t + columns + 2, t + columns + 1],
          6 * (j * columns + i),
        )
    }
  return { id: 'bay', positions, normals, colors, indices, uvs }
}

export function rockAndPine(route: Route) {
  const { ground } = land(route)
  const fixed: Instance[] = [],
    detail: Instance[] = []
  const random = rng(17)
  detail.push(obj('scree', 'scree', 'stone', [0, 0, 0]), obj('rushes', 'rushes', 'moss', [0, 0, 0]))
  let variation = 0
  const build = (x: number, s: number, r: number, h: number, id: string, out: Instance[]) => {
    const top = ground(x, s)
    if (top < -0.35) return
    const yaw = random() * 6
    out.push(
      obj(
        'basalt' + id,
        'basalt.' + (variation++ % 6),
        'stone',
        [x, top, -s],
        [2 * r, h * 1.52, 2 * r],
        rot(yaw, 0.12, 0.11),
      ),
    )
    if (h > 2.5) {
      for (let i = 0; i < 3; i++) {
        const theta = i * 2.094 + yaw
        const cx = x + Math.cos(theta) * r,
          cs = s + Math.sin(theta) * r
        out.push(
          obj(
            'chip' + id + '.' + i,
            'basalt.' + (variation++ % 6),
            'stone',
            [cx, ground(cx, cs), -cs],
            [r * 0.74, h * 0.44, r * 0.63],
            rot(theta, 0.2, 0.1),
          ),
        )
      }
    }
  }
  if (route === 'ford')
    rocks.forEach(({ x, s, radius, height }, i) => build(x, s, radius, height, 'main' + i, fixed))
  for (let i = 0; i < 190; i++) {
    let x = (random() > 0.5 ? 1 : -1) * (route === 'ford' ? 30 + random() * 22 : 7 + random() * 31)
    const s = -8 + random() * (route === 'ford' ? 151 : 94)
    if (route === 'port' && s > 23 && s < 84) {
      x = (x < 0 ? -1 : 1) * (34 + random() * 18)
    }
    let radius = 0.55 + random() * 3.8
    if (i > 65) {
      x = (random() > 0.5 ? 1 : -1) * (3.4 + random() * 23)
      radius *= 0.13
    }
    build(x, s, radius, radius * (0.48 + random() * 1.64), i + '', i > 65 ? detail : fixed)
  }
  if (route === 'port') {
    for (let i = 0; i < 44; i++) {
      const x = (random() - 0.5) * 102,
        s = 91 + random() * 35
      build(x, s, 1.74 + random() * 4.7, 1.33 + random() * 3.21, 'wall' + i, detail)
    }
  }
  if (route === 'port')
    for (let i = 0; i < 42; i++) {
      const x = (random() > 0.5 ? 1 : -1) * (6 + random() * 18)
      const s = -9 + random() * 31,
        h = 2 + random() * 5,
        y = ground(x, s)
      const out = i % 2 ? fixed : detail
      out.push(obj('pine' + i, 'cylinder', 'wood', [x, y + 0.27 * h, -s], [0.26, 0.69 * h, 0.26]))
      out.push(obj('foliage' + i, 'spruce', i % 2 ? 'pine' : 'fir', [x, y, -s], h, rot(random() * 6)))
    }
  return { fixed, detail }
}

export function flags(s: Journey, time: number) {
  const out: Instance[] = []
  for (const [i, p] of sites.entries()) {
    const ford = land('ford')
    const x = i === 1 ? -2.45 : 2.45,
      z = -p.s,
      y = ford.floor(x, p.s)
    const tint = i < s.samples || s.status === 'complete' ? 'ready' : 'signal'
    out.push(obj('stake' + i, 'cylinder', 'steel', [x, y + 1.8, z], [0.073, 4, 0.073]))
    out.push(obj('case' + i, 'box', tint, [x, y + 0.46, z], [0.91, 0.87, 0.78]))
    out.push(obj('cap' + i, 'box', 'ivory', [x, y + 0.93, z], [1, 0.09, 0.87]))
    for (let j = 0; j < 5; j++)
      out.push(
        obj(
          'flag' + i + '.' + j,
          'box',
          j === 1 ? 'ivory' : tint,
          [
            x + 0.14 + j * 0.275,
            y + 3.37 - 0.065 * j + 0.068 * Math.sin(time * 3 - j * 0.82),
            z + 0.08 * Math.cos(time * 3 - j * 0.7),
          ],
          [0.292, 0.82 - 0.104 * j, 0.08],
        ),
      )
    if (i === 2) {
      out.push(obj('finish', 'cylinder', 'steel', [-x, y + 1.8, z], [0.073, 4, 0.073]))
      for (let n = -4; n <= 4; n++)
        out.push(
          obj(
            'finish' + n,
            'box',
            n % 2 ? 'ivory' : tint,
            [(x * n) / 4, y + 3.67, z],
            [0.621, 0.51, 0.2],
          ),
        )
    }
  }
  return out
}

export function rover(s: Journey) {
  const out: Instance[] = []
  const [a, b, c, d] = s.contacts
  const y = (a.y + b.y + c.y + d.y) / 4
  const pitch = Math.atan((a.y + b.y - c.y - d.y) / 3.96)
  const roll = Math.atan((b.y + d.y - a.y - c.y) / 3.88)
  const heading = rot(-s.angle, pitch, roll)
  const place = (local: Vec3): Vec3 => {
    const [x, h, z] = rotate(heading, local)
    return [s.x + x, y + h, -s.s + z]
  }
  const panel = (name: string, surf: string, p: Vec3, size: Vec3, r?: Quaternion) => {
    out.push(
      obj(
        name,
        name === 'cab' ? 'windscreen' : 'coach',
        surf,
        place(p),
        size,
        r ? multiplyQuaternions(heading, r) : heading,
      ),
    )
  }
  panel('frame', 'smoke', [0, 0.56, 0], [1.54, 0.22, 3.47])
  panel('hood', 'enamel', [0, 0.91, -0.21], [1.78, 0.69, 3.37])
  panel('cab', 'glass', [0, 1.57, -0.31], [1.68, 0.76, 1.74])
  panel('roof', 'enamel', [0, 1.99, -0.19], [1.57, 0.115, 1.52])
  panel('cargo', 'ink', [0, 1.22, 1.03], [1.67, 0.58, 1.32])
  panel('trunk', 'steel', [0, 1.54, 1.04], [1.67, 0.065, 1.3])
  panel('rearGuard', 'steel', [0, 0.611, 1.71], [1.74, 0.15, 0.24])
  panel('receiverMount', 'smoke', [0, 0.49, 1.75], [0.38, 0.19, 0.32])
  panel('hitch', 'steel', [0, 0.48, 1.93], [0.14, 0.12, 0.17])
  panel('gasket', 'rubber', [0, 2.06, -0.14], [1.39, 0.098, 1.31])
  panel('locker', 'paint', [-0.21, 2.17, -0.14], [0.71, 0.22, 0.9])
  panel('tools', 'enamel', [0.391, 2.149, -0.11], [0.37, 0.17, 1.1])
  panel('boxA', 'ink', [-0.303, 1.69, 1.15], [0.68, 0.34, 0.69])
  panel('boxB', 'enamel', [0.387, 1.7, 1.19], [0.56, 0.36, 0.52])
  panel('windowLine', 'smoke', [0, 1.836, 0.47], [1.426, 0.046, 0.074])
  for (const [i, x] of [-0.48, -0.13, 0.268, 0.51].entries()) {
    panel('strap' + i, 'rubber', [x, 1.71, 1.16], [0.045, 0.36, 0.71])
    panel('buckle' + i, 'steel', [x, 1.708, 1.522], [0.065, 0.084, 0.025])
  }
  for (const n of [-1, 1]) {
    const id = 'spare' + n
    const wheel = rot(0, n * 0.5 * Math.PI)
    if (n > 0) {
      for (const [mesh, tint] of [
        ['casing', 'rubber'],
        ['rim', 'steel'],
        ['cleats', 'rubber'],
      ])
        out.push(
          obj(
            id + mesh,
            mesh,
            tint,
            place([-0.302, 1.236, 1.806]),
            0.849,
            multiplyQuaternions(heading, wheel),
          ),
        )
      out.push(
        obj(
          'badge',
          'cylinder',
          'smoke',
          place([-0.302, 1.236, 2.01]),
          [0.19, 0.069, 0.19],
          multiplyQuaternions(heading, wheel),
        ),
      )
    }
    for (const k of [-1, 1]) {
      const name = n + '.' + k
      panel('fender' + name, 'rubber', [n * 0.986, 1.062, k * 1.035], [0.54, 0.099, 1.02])
      panel('visor' + name, 'enamel', [n * 0.983, 1.112, k * 1.035], [0.538, 0.055, 0.81])
      panel('bar' + name, 'steel', [n * 0.947, 0.85, k * 1.48], [0.068, 0.51, 0.066], rot(0, -k * 0.461))
      panel('kicker' + name, 'rubber', [n * 0.97, 0.592, k * 1.585], [0.469, 0.574, 0.055])
      panel('tie' + name, 'ink', [n * 0.664, 2.143, -0.18 + 0.489 * k], [0.051, 0.23, 0.051])
    }
    panel('sideStep' + n, 'steel', [n * 0.941, 0.57, -0.1], [0.251, 0.105, 0.846])
    panel('mirrorPost' + n, 'smoke', [n * 0.947, 1.542, -0.813], [0.31, 0.039, 0.043])
    panel('mirror' + n, 'smoke', [n * 1.092, 1.612, -0.814], [0.109, 0.284, 0.129])
    panel('doorLine' + n, 'ink', [n * 0.875, 1.2, -0.29], [0.06, 0.04, 1.603])
    panel('frameB' + n, 'smoke', [n * 0.792, 1.566, -0.319], [0.075, 0.756, 0.058], rot(0, 0, n * 0.118))
    panel('rail' + n, 'smoke', [n * 0.736, 1.63, 1.12], [0.054, 0.13, 1.081])
    panel('lampBody' + n, 'rubber', [n * 0.669, 0.953, 1.696], [0.292, 0.267, 0.212])
    for (let f = 0; f < 3; f++)
      panel(
        'lamp' + n + '.' + f,
        f === 0 ? 'stripe' : 'signal',
        [n * 0.669, 0.877 + f * 0.077, 1.814],
        [0.21, 0.058, 0.038],
      )
    panel('lampFront' + n, 'window', [n * 0.59, 0.975, -1.903], [0.336, 0.129, 0.077])
    panel('roofRack' + n, 'smoke', [n * 0.667, 2.238, -0.17], [0.046, 0.047, 1.4])
    panel('bumper' + n, 'smoke', [n * 0.715, 0.616, 1.776], [0.277, 0.174, 0.222])
    panel('rackEnd' + n, 'smoke', [0, 2.176, -0.176 + 0.687 * n], [1.369, 0.119, 0.041])
    for (const k of [-1, 1])
      panel(
        'pillar' + n + '.' + k,
        'enamel',
        [n * 0.73, 1.562, -0.236 + k * 0.71],
        [0.086, 0.817, 0.087],
        rot(0, k === 1 ? 0.116 : -0.331, n * 0.099),
      )
  }
  out.push(beam('aerial', 'ink', place([-0.68, 1.63, 1.1]), place([-0.77, 2.77, 1.32]), 0.017))
  panel('receiver', 'signal', [-0.77, 2.77, 1.32], [0.048, 0.118, 0.048])
  for (const [i, w] of s.contacts.entries()) {
    const side = i % 2 === 0 ? -1 : 1
    const base = rot(-s.angle, 0, 0)

    const spin = -s.odometer / 0.5
    const q = multiplyQuaternions(base, rot(0, spin))
    const pt = (x: number, h = 0, z = 0): Vec3 => {
      const v = rotate(q, [side * x, h, z])
      return [w.x + v[0], w.y + 0.5 + v[1], -w.s + v[2]]
    }
    const axle = multiplyQuaternions(q, rot(0, 0, (-side * Math.PI) / 2))
    out.push(obj('tyre' + i, 'casing', 'rubber', pt(0), 1, axle))
    out.push(obj('tread' + i, 'cleats', 'rubber', pt(0), 1, axle))
    out.push(obj('hub' + i, 'rim', 'steel', pt(0), 1, axle))
    out.push(obj('lock' + i, 'cylinder', 'ink', pt(0.215), [0.19, 0.082, 0.19], axle))
    for (let j = 0; j < 7; j++) {
      const a = (j * 2 * Math.PI) / 7
      out.push(
        obj(
          'bolt' + i + '.' + j,
          'cylinder',
          'smoke',
          pt(0.208, 0.167 * Math.sin(a), 0.167 * Math.cos(a)),
          [0.048, 0.044, 0.048],
          axle,
        ),
      )
    }
  }
  return out
}

export function wake(s: Journey) {
  const out: Instance[] = []
  if (s.showTrail)
    for (const t of s.tracks) {
      const age = (s.tick - t.born) / 120,
        spread = age * 0.4
      if (t.water ? age > 1.55 : t.y < 0.01) continue
      const id = 'mark' + t.born + '.' + (out.length % 2)
      const h = t.water ? 0 : t.y
      out.push(
        obj(
          id,
          'box',
          t.water ? 'foam' : s.wetness > 0.2 ? 'smoke' : 'stone',
          [t.x, h + 0.027, -t.s],
          [t.water ? 0.43 + spread : 0.42, 0.017, t.water ? 0.13 : 0.44],
          rot(-t.angle),
        ),
      )
    }
  if (s.depth > 0 && Math.abs(s.velocity) > 0.7) {
    for (const [i, w] of s.contacts.entries())
      if (w.y < 0)
        for (let n = 0; n < 7; n++) {
          const t = (s.tick * 0.021 + n * 0.153) % 1,
            r = 0.04 + 0.05 * Math.sin(t * Math.PI)
          out.push(
            obj(
              'spray' + i + '.' + n,
              'box',
              'foam',
              [w.x + (i % 2 ? 1 : -1) * (0.29 + t * 0.63), t * (1 - t) * 2.72, -w.s + t * 0.67],
              [r, r * 2, r],
              rot(t, 0.45),
            ),
          )
        }
  }
  return out
}
