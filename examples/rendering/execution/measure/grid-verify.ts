/** Independent screen and skin oracles. Read through the same slots as depth, colour and shadows. */
import { extent, feature, lifetime, pass, read, texture, wgsl, write } from '@everlight/rendering'
import type { RenderView } from '@everlight/rendering/host'
import type { Pixels } from '@everlight/rendering/device'
import { corners, camera, size } from './grid-input'
const stride = 256,
  lines = 94
export const checkGrid = feature(
  'grid.inspect',
  { category: 'debug', description: 'Read every drawn index and its current and prior position.' },
  texture('grid.points', {
    format: 'rgba32float',
    size: extent.fixed(stride, 2 * lines + 2),
    lifetime: lifetime.frame(),
  }),
  pass.image('grid.inspectPoints', {
    effect: true,
    reads: [
      read('scene.vertices', { as: 'grid_vertices' }),
      read('scene.indices', { as: 'grid_indices' }),
      read('gbuffer.motion', { as: 'grid_motion' }),
      read('gbuffer.material', { as: 'grid_material' }),
    ],
    writes: [write('grid.points', { as: 'points' })],
    program: {
      uses: ['scene.deform', 'shadow.cascadeLookup'],
      code: wgsl`
      fn kernel(id:vec3u)->Out{
        if (id.y == 188u) { return Out(u.shadow_matrices[0][id.x % 4u]); }
        if (id.y == 189u) {
          let pixel = vec2i(480 + i32(id.x), 300);
          return Out(vec4f(textureLoad(grid_motion,pixel,0).xy, textureLoad(grid_material,pixel,0).a,1.0));
        }
        let corner = min(23813u,(id.y % 94u)*256u+id.x);
        let key = grid_indices[corner].vertex;
        return Out(scene_deform(key,vec4f(grid_vertices[key].position,0.0),id.y/94u));
      }
    `,
    },
  }),
)

function requireThat(valid: boolean, what: string) {
  if (!valid) throw Error(what)
}
/** Both eyes and the fixed light project each column to a vertical line. */
export type Column = { x: number; lo: number; hi: number }
export function coverage(p: Pixels, columns: Column[], name: string) {
  const { width, height, data, channels } = p
  const edges = columns[0].x < columns.at(-1)!.x ? columns : [...columns].reverse()
  const first = edges[0].x,
    last = edges.at(-1)!.x
  requireThat(
    edges.every((c, i) => c.hi > c.lo && (!i || c.x > edges[i - 1].x)),
    name + ' projection',
  )
  let k = 1,
    covered = 0,
    interior = 0,
    miss = 0,
    stale = 0
  const lo = new Float64Array(width),
    hi = new Float64Array(width)
  for (let i = 0; i < width; i++) {
    while (k < edges.length - 1 && i + 0.5 > edges[k].x) k++
    const a = edges[k - 1],
      b = edges[k]
    const t = (i + 0.5 - a.x) / (b.x - a.x)
    lo[i] = a.lo + (b.lo - a.lo) * t
    hi[i] = a.hi + (b.hi - a.hi) * t
  }
  // Exclude only a one-pixel band on each side of the projected contour.
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const z = data[(j * width + i) * channels]
      if (!Number.isFinite(z)) throw Error(name + ' depth')
      if (z > 0) covered++
      if (i + 0.5 > first + 1 && i + 0.5 < last - 1 && j + 0.5 > lo[i] + 1 && j + 0.5 < hi[i] - 1) {
        interior++
        if (z <= 0) miss++
      } else if (
        z > 0 &&
        (i + 0.5 < first - 1 || i + 0.5 > last + 1 || j + 0.5 < lo[i] - 1 || j + 0.5 > hi[i] + 1)
      )
        stale++
    }
  requireThat(
    interior > 0 && covered > 0 && miss === 0 && stale === 0,
    name + ' ' + JSON.stringify({ first, last, covered, interior, miss, stale }),
  )
  return { covered, interior, miss, stale }
}
function offsets(t: number, joints: number) {
  return Array.from({ length: 64 }, (_, i) => {
    const u = (i * (joints - 1)) / 63,
      k = Math.floor(u),
      w = u - k
    const delta = (j: number) => Math.sin(2 * Math.PI * (t / 60 + j / joints)) * 0.05
    return delta(k) * (1 - w) + delta(Math.ceil(u)) * w
  })
}
export async function validateGrid(view: RenderView, eye: number, t: number, joints: number) {
  const { data } = await view.capture('grid.points')
  const now = offsets(t, joints),
    before = offsets(Math.max(0, t - 1), joints)
  const [cx, cy, cz] = camera(eye).position
  let error = 0,
    history = 0,
    badSigns = 0
  for (let n = 0; n < corners.length; n++) {
    const j = corners[n],
      i = j % 64,
      x = i / 63,
      y = (j >>> 6) / 63
    const a = 4 * n,
      b = a + 4 * stride * lines
    error = Math.max(error, Math.hypot(data[a] - x, data[a + 1] - y, data[a + 2] - now[i]))
    history = Math.max(
      history,
      Math.hypot(data[b] - x + cx, data[b + 1] - y + cy, data[b + 2] - before[i] + cz),
    )
    if (Math.sign(data[a + 3]) !== (t ? 1 : -1) || Math.sign(data[b + 3]) !== (t ? 1 : -1)) badSigns++
  }
  requireThat(
    error <= 0.0001 && history <= 0.0001 && badSigns === 0,
    JSON.stringify({ t, eye, error, history, badSigns }),
  )
  const matrix = data.slice(8 * lines * stride, 8 * lines * stride + 16)
  const body = now.map((z, i) => {
    const scale = 1440 / (cz - z)
    return { x: 640 + (i / 63 - cx) * scale, lo: 360 - cy * scale, hi: 360 + (1 - cy) * scale }
  })
  const shadow = now.map((z, i) => {
    const project = (r: number, y: number) =>
      matrix[r] * (i / 63 - cx) + matrix[r + 4] * (y - cy) + matrix[r + 8] * (z - cz) + matrix[r + 12]
    const a = 256 * (1 - project(1, 0)),
      b = 256 * (1 - project(1, 1))
    return { x: 256 * (1 + project(0, 0)), lo: Math.min(a, b), hi: Math.max(a, b) }
  })
  const depth = await view.capture('scene.depth')
  const cast = await view.capture('shadow.cascades', { layer: 0 })
  requireThat(
    depth.width === size[0] && depth.height === size[1] && cast.width === 512 && cast.height === 512,
    'resolution',
  )
  const bodyMask = coverage(depth, body, 'body ' + t)
  const shadowMask = coverage(cast, shadow, 'shadow ' + t)
  let uv = 0,
    reactive = 0
  for (let i = 0; i < stride; i++) {
    const x = 480.5 + i,
      k = body.findIndex((c) => c.x >= x)
    requireThat(k > 0, 'motion strip')
    const s = (x - body[k - 1].x) / (body[k].x - body[k - 1].x)
    const a = (1 - s) / (cz - now[k - 1]),
      b = s / (cz - now[k])
    const factor = 1 - 1 / (a * (cz - before[k - 1]) + b * (cz - before[k]))
    const o = 4 * ((2 * lines + 1) * stride + i)
    uv = Math.max(
      uv,
      Math.abs(data[o] - ((x - 640) * factor) / 1280),
      Math.abs(data[o + 1] - ((300.5 - 360) * factor) / 720),
    )
    reactive = Math.max(reactive, Math.abs(data[o + 2] - (t ? 0.25 : 1)))
  }
  requireThat(uv <= 0.00001 && reactive <= 1 / 255, 'motion ' + JSON.stringify({ t, eye, uv, reactive }))
  return { id: view.id, error, history, badSigns, uv, reactive, body: bodyMask, shadow: shadowMask }
}
