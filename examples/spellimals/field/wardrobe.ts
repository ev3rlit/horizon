import * as T from 'three'
import type { Member } from '../campaign/types'
import type { SpeciesId } from '../species'
import { kit } from './props'
import { clearGroup, type Hamlet } from './models'

// Measurements in the rest frame of each body bone (art/source/animals.py).
// The saddle fits the back. The collar sits behind the jaw and the ornaments
// hang on opposite shoulders, so the two independent slots stay legible.
type Fit = { neck: number; collar: number; width: number; rise: number; back: number }
const fit: Record<SpeciesId, Fit> = {
  rabbit: { neck: 0.77, collar: 0.22, width: 0.45, rise: 0.98, back: -0.31 },
  hippo: { neck: 0.89, collar: 0.39, width: 0.61, rise: 1.22, back: -0.22 },
  sheep: { neck: 1, collar: 0.37, width: 0.53, rise: 1.44, back: -0.28 },
  cat: { neck: 0.76, collar: 0.25, width: 0.44, rise: 1.06, back: -0.25 },
  llama: { neck: 1.36, collar: 0.55, width: 0.44, rise: 1.45, back: -0.25 },
  camel: { neck: 1.22, collar: 0.67, width: 0.47, rise: 1.59, back: -0.2 },
  deer: { neck: 1.36, collar: 0.49, width: 0.34, rise: 1.45, back: -0.25 },
}
function sew(root: T.Group, m: Member, library: Hamlet) {
  function bell(x: number, y: number, z: number, scale: number) {
    const node = library.copy('Bell')
    node.position.set(x, y, z)
    node.scale.setScalar(scale)
    root.add(node)
  }
  const { neck: y, collar: z, width: w, back, rise } = fit[m.species]
  const { gear, look } = m
  const k = kit(root)
  const gold = 0xd3a663,
    red = 0x934533,
    blue = 0x497572
  const hue = gear === 'scarf' ? red : gear === 'knot' ? blue : 0x63503a
  if (gear) {
    k.rim(hue, 0, y, z, w * 2.13, w * 1.94, gear === 'scarf' ? 3.7 : 1.95, [1.39, 0, 0])
    if (gear === 'scarf') {
      k.rim(0xbe7a4b, 0, y + 0.054, z, w * 2.27, w * 2.03, 1.05, [1.39, 0, 0])
      k.box(red, -w, y - 0.18, z - 0.055, 0.116, 0.52, 0.18, [0.57, 0.26, -0.23])
      k.box(gold, -w - 0.06, y - 0.335, z - 0.17, 0.114, 0.082, 0.194, [0.57, 0.26, -0.23])
    }
    if (gear === 'bell') bell(-w, y - 0.127, z + 0.1, 0.56)
    if (gear === 'knot') {
      for (const d of [-1, 1]) {
        k.rim(blue, -w, y, z + d * 0.126, 0.35, 0.21, 1.16, [d * 0.34, 1.57, 0])
        k.box(blue, -w, y - 0.142, z + d * 0.072, 0.064, 0.29, 0.062, [d * -0.43, 0, 0])
      }
      k.ball(gold, -w, y, z, 0.151, 0.145, 0.146)
    }
  }
  if (look === 'keeperBell') {
    k.rim(gold, 0, y + 0.08, z, w * 2.19, w * 2.05, 1.23, [1.39, 0, 0])
    bell(w, y - 0.145, z + 0.08, 0.72)
    k.ball(red, w, y + 0.092, z + 0.07, 0.156, 0.151, 0.153)
  }
  if (look === 'brooch') {
    for (const a of [-1.2, -0.6, 0, 0.6, 1.2]) {
      k.ball(
        a === 0 ? 0xffb435 : 0xc43b23,
        w + 0.03,
        y + 0.142 * Math.cos(a),
        z + 0.14 * Math.sin(a),
        0.09,
        0.31,
        0.134,
        [a, 0, 0],
      )
    }
    k.ball(gold, w + 0.082, y, z, 0.136, 0.119, 0.131)
  }
  if (look === 'saddle') {
    k.ball(0x324056, 0, rise - 0.16, back, w * 2.33, 0.54, 0.72)
    for (const d of [-1, 1]) {
      k.box(0x31465e, d * w, rise - 0.31, back, 0.108, 0.49, 0.61)
      k.box(gold, d * w, rise - 0.52, back, 0.122, 0.04, 0.65)
      for (const a of [0, Math.PI * 0.333, -Math.PI * 0.333])
        k.box(gold, d * (w + 0.057), rise - 0.29, back, 0.033, 0.27, 0.069, [a, 0, 0])
    }
    k.box(gold, 0, rise + 0.116, back, 0.2, 0.026, 0.2, [0, Math.PI / 4, 0])
  }
  k.bake()
}

export function wardrobe(parent: T.Group, library: Hamlet) {
  const clothes = new Map<number, { key: string; node: T.Group }>()
  return {
    hide() {
      for (const { node } of clothes.values()) node.visible = false
    },
    dress(m: Member) {
      if (!m.gear && !m.look) return
      const key = [m.species, m.gear, m.look].join('/')
      const prev = clothes.get(m.id)
      const node = prev?.node ?? new T.Group()
      if (prev?.key !== key) {
        clearGroup(node)
        sew(node, m, library)
        node.matrixAutoUpdate = false
        parent.add(node)
        clothes.set(m.id, { key, node })
      }
      node.visible = true
      return node
    },
  }
}
