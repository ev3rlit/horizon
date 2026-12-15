import type * as T from 'three/webgpu'
import { dFdx, dFdy, dot, float, mix, step, texture, vec2, vec3 } from 'three/tsl'

type V2 = T.Node<'vec2'>
type V3 = T.Node<'vec3'>

// A triangle of equilateral lattice sites. Absolute integer sites select
// signed UV transforms. Each edge sees the same two transforms from both
// sides. Squared barycentrics remove the kink at a vanishing corner.
export function patchTriangle(q: V2, noise: T.Texture) {
  const grid = vec2(q.x.sub(q.y.mul(0.577350269)), q.y.mul(1.154700538)).mul(1.6444)
  const cell = grid.floor()
  const f = grid.fract()
  const upper = step(1, f.x.add(f.y))
  const first = f.x.add(f.y).oneMinus().abs()
  const next = mix(f.x, f.y.oneMinus(), upper)
  const last = mix(f.y, f.x.oneMinus(), upper)
  const bary = vec3(first, next, last)
  const square = bary.mul(bary)
  const weights = square.div(dot(square, square).max(1e-7).sqrt())
  const signed = (i: V2) => {
    // GB are separate seeded value noise fields. Take samples at lattice
    // points, crossing the 512-texel tile with relatively prime strides.
    const lookup = vec2(i.x.mul(11).add(i.y.mul(7)), i.x.mul(-7).add(i.y.mul(11)))
    const shift = texture(noise, lookup.mul(4).add(0.5).div(512)).level(float(0)).gb
    const turn = step(vec2(0.5), shift).mul(2).sub(1)
    return { coord: q.mul(turn).add(shift.mul(2)), turn }
  }
  return {
    a: signed(cell.add(upper)),
    b: signed(cell.add(vec2(1, 0))),
    c: signed(cell.add(vec2(0, 1))),
    weights,
  }
}

// The input is linear packed data, not a Gaussian colour space. Preserve
// variance around measured channel means without remapping the distribution.
// Differentiate the unwrapped UV, never the discontinuous tile offset.
export function patchMeasurements(
  noise: T.Texture,
  cover: T.Texture,
  relief: T.Texture,
  q: V2,
  surface: boolean,
  mip: number,
) {
  const { a, b, c, weights: w } = patchTriangle(q, noise)
  const dx = dFdx(q),
    dy = dFdy(q)
  const mix3 = (a: V3, b: V3, c: V3) => a.mul(w.x).add(b.mul(w.y)).add(c.mul(w.z))
  const roots = vec3(0.549, 0.494, 0.502)
  const base = vec3(0.5, 0.5, 0.459)
  function sample({ coord, turn }: typeof a) {
    const read = (map: T.Texture) => {
      const t = texture(map, coord)
      return surface ? t.grad(dx.mul(turn), dy.mul(turn)).rgb : t.level(float(mip)).rgb
    }
    const slope = read(relief).sub(base)
    return { health: read(cover).sub(roots), grade: vec3(slope.rg.mul(turn), slope.b) }
  }
  const A = sample(a),
    B = sample(b),
    C = sample(c)
  return {
    health: mix3(A.health, B.health, C.health).add(roots).saturate(),
    grade: mix3(A.grade, B.grade, C.grade).add(base).saturate(),
  }
}
