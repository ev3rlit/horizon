import * as operation from 'everlight-engine/operation'
import * as animation from 'everlight-engine/animation'
import { morph } from '@everlight/deformation'
import type { Geometry } from 'everlight-engine/geometry'
import { EngineFault, type Result } from 'everlight-engine/result'
import { span } from './span'

export function unwrap<T>(r: Result<T>): T {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}

const section = {
  id: 'span',
  sites: { input: 'section' },
  params: { travel: { input: 'travel' }, width: { input: 'width' } },
  directions: { kind: 'surface' },
} as const

/** The same recipe can be saved as JSON, then linked for either orientation. */
export function hoseSource(): animation.AnimationSource {
  const resize = operation.partial(morph.offset, section, span)
  const result = operation.pipe({ input: 'surface' }, resize)
  return {
    kind: 'animation.source',
    version: 1,
    id: 'hose',
    library: 'morph@1',
    inputs: {
      surface: { source: 'hose', contract: 'surface.bind@1', clock: 'pose' },
      section: { source: 'sleeves', contract: 'section@1', clock: 'pose' },
      travel: { source: 'outlet', contract: 'displacement@1', clock: 'pose' },
      width: { source: 'profile', unit: 'ratio', clock: 'pose' },
    },
    ...animation.animationRecipe({ result }),
  }
}
const smooth = (v: number) => {
  const t = Math.max(0, Math.min(1, v))
  return t * t * (3 - 2 * t)
}
export function hose(axis: 0 | 2 = 0, segments = 16) {
  const centers = Array.from({ length: 9 }, (_, k): [number, number, number] => {
    const y = 0.35 * Math.sin((Math.PI * k) / 8)
    return axis === 0 ? [k / 4, y, 0] : [0, y, k / 4]
  })
  const tube = operation.geometry.tube(centers, 0.05, segments)
  const surface = unwrap(operation.execute(unwrap(operation.compile(tube)), {}))
  const sites = unwrap(
    morph.sites(surface, {
      address: { kind: 'stations', centers, radius: 0.06 },
      fields: centers.map((_, k) => ({
        carry: smooth((k - 1) / 6),
        wall: smooth(1 - Math.abs(k - 4) / 3),
      })),
    }),
  )
  const plan = unwrap(morph.compile(hoseSource()))
  const session = unwrap(plan.open({}, { surface, section: sites }))
  return {
    surface,
    plan,
    session,
    centers,
    frame(distance = 0.4, width = 0.9, lift = 0) {
      const travel = axis === 0 ? [distance, lift, 0] : [0, lift, distance]
      const sample = unwrap(session.evaluate({ width, travel }))
      return sample.values.result as Geometry
    },
  }
}
