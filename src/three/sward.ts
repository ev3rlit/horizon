import * as T from 'three/webgpu'
import { hash } from '../engine/terrain'

// One near-field mesh per climate. Fine blades occupy only a fraction
// of the root window. The tallest stems and outward blades need a second
// segment to arc under their weight. Short blades can be one triangle.
export function sward(dry: boolean) {
  const p: number[] = [],
    uv: number[] = [],
    ids: number[] = []
  const count = dry ? 29 : 18,
    jointed = dry ? 15 : 6
  for (let i = 0; i < count; i++) {
    const rand = (j: number) => hash(i, j, dry ? 195 : 614)
    const a = i * 2.399963 + (rand(3) - 0.5) * 0.92
    const dir = a + (rand(2) - 0.5) * 1.93,
      twist = a + 0.41 + (rand(5) - 0.5) * 1.1
    const dx = Math.sin(dir),
      dz = -Math.cos(dir)
    const r = Math.sqrt(rand(1))
    const h = (0.56 + rand(4) * 0.62) * (1.1 - 0.38 * r) * (i === 0 ? 1.26 : 1)
    const width = (dry ? 0.01 : 0.014) + rand(6) * (dry ? 0.011 : 0.017)
    const lean = (0.052 + (0.052 + rand(7) * 0.42) * r) * (dry ? 0.95 : 1.193)
    const tone = i === 0 ? 1.3 : 0.018 + 0.965 * rand(8)
    const base = p.length / 3
    const point = (t: number, s: number) => {
      const root = r * (dry ? 0.092 + t * 0.105 : 0.207 + t * 0.146)
      const bow = lean * t * t
      const reed = Math.max(0, t)
      const w = width * (1 - 0.53 * reed)
      p.push(
        Math.cos(a) * root + Math.cos(twist) * bow + dx * w * s,
        t < 0 ? -0.17 : h * reed,
        Math.sin(a) * root + Math.sin(twist) * bow + dz * w * s,
      )
      uv.push(tone, reed)
    }
    point(-0.17, -1)
    point(-0.17, 1)
    let k = base
    if (i < jointed) {
      point(0.55, -1)
      point(0.55, 1)
      ids.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)
      k += 2
    }
    point(1, 0)
    ids.push(k, k + 1, k + 2)
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(p, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.setIndex(ids)
  geo.computeVertexNormals()
  return geo
}
