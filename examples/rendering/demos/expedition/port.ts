import { rotate } from '@everlight/rendering/host'
import { beam, obj, rng, rot } from '../kit'
import type { Instance, Vec3 } from '../spec'
import { dock, land, yard } from './land'
import { gate, type Journey } from './travel'

export function port() {
  const fixed: Instance[] = [],
    detail: Instance[] = []
  const add = (surface: string, p: Vec3, size: Vec3, roll = 0, fine = false) => {
    const out = fine ? detail : fixed
    out.push(obj((fine ? 'trim' : 'port') + out.length, 'box', surface, p, size, rot(0, 0, roll)))
  }
  function gable(x: number, y: number, s: number, w: number, length: number, tint: string) {
    // Twin pitched roofs with timber ends.
    const angle = 0.43
    for (const side of [-1, 1]) {
      add(tint, [x + side * w * 0.25, y + w * 0.11, -s], [0.56 * w, 0.19, length], -side * angle)
      for (const end of [-1, 1])
        add(
          'ivory',
          [x + side * w * 0.25, y + w * 0.11, -s + (end * length) / 2],
          [w * 0.563, 0.21, 0.18],
          -side * angle,
          true,
        )
    }
    add('smoke', [x, y + 0.223 * w, -s], [0.21, 0.21, length + 0.22])
    for (let n = 0; n < 5; n++)
      add('wood', [x, y + w * 0.042 * (n + 0.37), -s], [w * (0.88 - 0.18 * n), w * 0.045, length - 0.9])
  }
  const random = rng(179)
  for (const side of [-1, 1]) {
    for (let n = 0; n < 3; n++) {
      const x = side * (9.5 + 0.42 * n),
        s = 60.8 + 8 * n,
        h = 3.4 + random() * 1.6
      const p = land('port').ground(x, s)
      add('wood', [x, 0.69, -s], [6, 2.6, 7.5])
      add(n === 1 ? 'paint' : n === 0 ? 'brick' : 'cloth', [x, h / 2 + 2, -s], [5.6, h, 7])
      gable(x, h + 2, s, 6.2, 7.8, n === 2 ? 'navy' : 'smoke')
      for (const offset of [-1.3, 1.3]) {
        add('glass', [x + offset, 3.86, -s + 3.51], [1.3, 1.68, 0.11])
        add('ivory', [x + offset, 3.86, -s + 3.59], [1.48, 0.12, 0.09], 0, true)
        add('ivory', [x + offset, 3.86, -s + 3.59], [0.12, 1.86, 0.09], 0, true)
        add('window', [x - side * 2.84, 3.76, -s + offset], [0.15, 1.4, 1.41])
      }
      if (p < 1)
        for (let i = 0; i < 3; i++) add('wood', [x - 2 + i * 2, 0, -s + 3.45], [0.29, 4.2, 0.29])
    }
  }
  // Pier deck, side piers and ropes flanking the water.
  add('wood', [0, dock - 0.22, -42], [12.3, 0.4, 36])
  for (let n = 0; n < 72; n++)
    add(n % 3 ? 'wood' : 'plank', [0, dock, -24.25 - 0.5 * n], [12.3, 0.068, 0.48], 0, true)
  for (const side of [-1, 1]) {
    for (let n = 0; n < 13; n++) {
      const p: Vec3 = [side * 5.95, 1.13, -24 - 3 * n]
      fixed.push(obj('pile' + fixed.length, 'cylinder', 'wood', p, [0.31, 4.32, 0.31]))
      add('ivory', [p[0], 3.14, p[2]], [0.31, 0.2, 0.31], 0, true)
      if (n < 12) {
        const low: Vec3 = [p[0], 2.59, p[2] - 1.5]
        detail.push(beam('cable' + detail.length, 'ink', [p[0], 3, p[2]], low, 0.057))
        detail.push(beam('cable' + detail.length, 'ink', [p[0], 3, p[2] - 3], low, 0.057))
      }
    }
    for (let n = 0; n < 5; n++) {
      const x = side * (3.74 + random() * 0.35),
        s = 3 + n * 4.32
      const y = land('port').ground(x, s)
      add('wood', [x, y + 0.46, -s], [0.13, 1, 0.13])
      add('stripe', [x, y + 0.89, -s], [0.15, 0.16, 0.15])
    }
    // Split lock gate with diagonal hazard markings.
    add('smoke', [side * 3, 3.43, -gate], [0.53, 3.45, 0.72])
    add('stripe', [side * 3, 5.27, -gate], [0.61, 0.26, 0.82])
    for (let face of [-1, 1]) {
      for (let n = 0; n < 6; n++)
        add(
          n % 2 ? 'enamel' : 'ink',
          [side * (0.215 + 0.5 * n), 3.14, -gate + face * 0.28],
          [0.33, 0.77, 0.1],
          -0.36,
        )
    }
  }
  add('navy', [0, 3, -gate], [5.82, 2.06, 0.48])
  add('signal', [0, 4.15, -gate], [5.9, 0.15, 0.55])
  // Harbour warehouse. Door and roof enclose a traversable interior.
  add('wood', [0, 1.72, -69], [12.4, 0.67, 22])
  for (const side of [-1, 1]) {
    add('paint', [side * 5.8, 4.9, -70], [0.38, 5.8, 16])
    add('paint', [side * 4.13, 4.9, -62], [3.4, 5.8, 0.33])
    add('ivory', [side * 2.49, 4.87, -61.78], [0.19, 5.72, 0.12])
    for (let i = 0; i < 7; i++)
      add('navy', [side * (2.73 + i * 0.46), 4.82, -61.77], [0.065, 5.5, 0.13], 0, true)
    for (let i = 0; i < 5; i++) {
      const z = -62.4 - 3.71 * i
      add('wood', [side * 5.32, 4.86, z], [0.38, 5.76, 0.38])
      add('wood', [side * 4.25, 6.55, z], [3.04, 0.28, 0.26], side * 0.78, true)
      add('window', [side * 5.51, 5.51, z - 1.27], [0.19, 2.1, 1.85])
      if (side === 1) add('wood', [0, 7.19, z], [11, 0.3, 0.32])
    }
    for (let i = 0; i < 9; i++) {
      const x = side * (3.52 + random()),
        h = 1.5 + random(),
        z = -67.2 - i * 1.09
      add(i % 2 ? 'wood' : 'plank', [x, h / 2 + 2, z], [1.4, h, 1])
      add('steel', [x, h + 1.86, z], [1.44, 0.13, 1.04], 0, true)
    }
  }
  add('paint', [0, 5, -78], [11.7, 6.2, 0.34])
  add('ivory', [0, 7.73, -61.7], [11.81, 0.34, 0.21])
  gable(0, 7.77, 70, 12.92, 17.33, 'roof')
  add('navy', [0, 6.6, -61.76], [3.65, 1.61, 0.26])
  add('wood', [0, 2.55, -75], [3.85, 0.92, 1.55])
  // Both the doorway and the item carry a matching raised 27 seal.
  for (const [k, z] of [-61.59, -74.83].entries()) {
    const y = k ? 4.1 : 6.6
    const scale = k ? 0.59 : 1
    for (const [i, bars] of ['abdeg', 'abc'].entries()) {
      const cx = (i === 0 ? -0.56 : 0.56) * scale
      for (const bar of bars) {
        const mx = 'bc'.includes(bar) ? 0.356 : bar === 'e' ? -0.356 : 0
        const my =
          bar === 'a' ? 0.55 : bar === 'd' ? -0.55 : bar === 'b' ? 0.28 : bar === 'g' ? 0 : -0.28
        const horizontal = 'adg'.includes(bar)
        add(
          'ivory',
          [cx + mx * scale, y + my * scale, z],
          [scale * (horizontal ? 0.85 : 0.14), scale * (horizontal ? 0.14 : 0.55), 0.09],
        )
      }
    }
  }
  return { fixed, detail }
}

export function harborLife(state: Journey, time: number) {
  const out: Instance[] = []
  out.push(
    obj('plate', 'box', state.exchanged ? 'ready' : 'roof', [0, 4.13, -yard - 3], [2.53, 2.17, 0.22]),
  )
  for (let i = 0; i < 7; i++) {
    const x = (i % 2 ? 1 : -1) * (9.3 + i * 3.22),
      s = 33.6 + i * 2.95,
      y = 0.32 + 0.09 * Math.cos(time * 1.13 + i * 7.5)
    const id = 'boat' + i
    const yaw = 0.38 * Math.sin(i * 19.2 + 1) + (i % 2 ? 0.46 : -0.27) + (i % 3 ? 0 : Math.PI)
    const q = rot(yaw, 0.019 * Math.cos(time + i * 3), 0.055 * Math.sin(i * 3 + time))
    const point = (p: Vec3): Vec3 => {
      const [u, v, w] = rotate(q, p)
      return [x + u, y + v, -s + w]
    }
    const hull = (tag: string, mesh: string, tint: string, local: Vec3, scale: Vec3 | number = 1) =>
      out.push(obj(id + tag, mesh, tint, point(local), scale, q))
    hull('base', 'hull', i % 2 ? 'paint' : 'roof', [0, 0, 0])
    hull('rail', 'gunwale', 'cloth', [0, 0.58, 0])
    hull('pilot', 'bridge', 'cloth', [0, 1.07, 0.59])
    hull('glass', 'bridge', 'glass', [0, 1.55, 0.59], [0.985, 0.41, 0.985])
    hull('top', 'bridge', i % 2 ? 'smoke' : 'roof', [0, 1.82, 0.59], [1.16, 0.149, 1.165])
    hull('bin', 'box', 'wood', [0.21, 0.83, -1.22], [0.98, 0.51, 0.68])
    const tip = point([0, 4.63, -0.61])
    out.push(beam(id + 'mast', 'steel', point([0, 0.49, -0.61]), tip, 0.074))
    out.push(beam(id + 'guy', 'smoke', point([0, 0.56, -2.69]), tip, 0.021))
    out.push(
      beam(id + 'crosstie', 'steel', point([-0.84, 3.21, -0.61]), point([0.84, 3.21, -0.61]), 0.064),
    )
    for (const sign of [-1, 1]) {
      hull('fender' + sign, 'sphere', 'rubber', [sign * 1.14, 0.36, 0.6], [0.32, 0.65, 0.29])
      out.push(beam(id + 'halyard' + sign, 'ink', point([sign * 0.92, 0.61, 2.08]), tip, 0.028))
    }
  }
  if (state.weather && !state.lean && state.s < 62) {
    const random = rng(271)
    for (let i = 0; i < 98; i++) {
      const x = state.x + random() * 22 - 11,
        z = -state.s + random() * 22 - 11
      const y = land('port').floor(state.x, state.s) + ((random() * 13 - ((time * 9) % 13) + 13) % 13)
      out.push(obj('rain' + i, 'box', 'sleet', [x, y, z], [0.016, 0.44, 0.016], rot(0, 0.01, 0.18)))
    }
  }
  return out
}
