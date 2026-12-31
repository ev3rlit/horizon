import * as observation from 'everlight-engine/observation'
import * as representation from '@everlight/rendering/representation'
import type { Pose } from './route'

/** Visual policy only. A footprint is not permission to answer an identity,
 * collision or optical-depth query. Each edit changes one input of the planting declaration. */
export const planting = { density: 1, grass: true, farGrass: true, detail: true, surface: true }
export type Planting = typeof planting
export type Cover = Omit<Planting, 'density'>
export const forms = ['moments', 'crowns', 'boughs'] as const
export type Form = (typeof forms)[number]
const channels = ['canopy.color', 'canopy.coverage']
export const recipe: representation.Declaration = {
  version: 1,
  subject: 'watershed',
  offers: forms.map((id) => ({ id, from: id + 'Page', use: 'grove.read@1', options: {} })),
  demands: [{ id: 'landscape', requires: channels, max: { edgePx: 2 }, estimated: true }],
}
// These are estimated world footprints in the local crown frame. The mesh
// is the authored reference. No numerical silhouette guarantee is inferred.
const widths = { moments: 2.35, crowns: 0.083, boughs: 0 }
const program = representation.compile(
  recipe,
  Object.fromEntries(
    forms.map((id) => [
      id + 'Page',
      {
        provides: channels,
        bounds: { edgeM: { value: widths[id], proof: 'estimate' as const } },
      },
    ]),
  ),
  { 'grove.read@1': representation.direct },
)
const fields = forms.map((id) => id + 'Page')
const grant = observation.authorize({
  id: 'atlas',
  scope: 'copperbend',
  generation: 1,
  fields,
  span: [0, 1],
})

/** A camera-space table, not a table of world positions. The same immutable
 * draw prescriptions apply to every tile at a given projected footprint.
 * Round depth down and reserve room for the off-axis edge of a 16:9 view. */
export function policy(h: 1080 | 2160, fov: number) {
  const pinned = observation.pin(
    {
      source: 'live',
      scope: 'copperbend',
      generation: 1,
      revision: 1,
      at: 0,
      committedThrough: 0,
      values: Object.fromEntries(forms.map((id) => [id + 'Page', id])),
    },
    grant,
  )
  if (!pinned.ok) throw Error(pinned.error.code)
  const eye = {
    size: [(h * 16) / 9, h] as const,
    camera: { position: [0, 0, 0] as const, rotation: [0, 0, 0, 1] as const, near: 0.1, fov },
  }
  const y = Math.tan(fov * 0.5),
    x = (y * 16) / 9
  const scale = Math.hypot(1 + x, 1 + y) / Math.SQRT2
  try {
    const choose = (depth: number) => {
      const projection = { bounds: { center: [0, 0, -depth] as const, radius: 0 }, scale }
      const response = representation.query(
        program,
        pinned.value,
        [
          {
            id: 'stand',
            demand: 'landscape',
            eye,
            routes: forms.map((offer) => ({ offer, projection })),
          },
        ],
        { deviceBytes: 0 },
      )
      const id = response.value('stand')
      if (id !== 'moments' && id !== 'crowns' && id !== 'boughs')
        throw Error('Unknown canopy representation')
      return id
    }
    function boundary(target: Form) {
      // Find the first logarithmic bin at which the selected route suffices.
      let lo = -1,
        hi = 128
      while (lo + 1 < hi) {
        const mid = (lo + hi) >>> 1
        if (forms.indexOf(choose(2 ** (mid / 8))) <= forms.indexOf(target)) hi = mid
        else lo = mid
      }
      return 2 ** (hi / 8)
    }
    const local = boundary('crowns'),
      distant = boundary('moments')
    return {
      local,
      distant,
      at: (z: number): Form => (z >= distant ? 'moments' : z >= local ? 'crowns' : 'boughs'),
    }
  } finally {
    pinned.value.release()
  }
}
export function forward(eye: Pose) {
  const c = Math.cos(eye.pitch)
  const x = Math.sin(eye.yaw) * c,
    y = Math.sin(eye.pitch),
    s = Math.cos(eye.yaw) * c
  return (p: { x: number; y: number; s: number }) =>
    x * (p.x - eye.x) + y * (p.y - eye.y) + s * (p.s - eye.s)
}
