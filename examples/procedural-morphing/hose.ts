import { z } from 'zod'
import * as operation from 'everlight-engine/operation'
import * as animation from 'everlight-engine/animation'
import { deform, morph, type Layout } from '@everlight/deformation'
import type { Geometry } from 'everlight-engine/geometry'
import { EngineFault, type Result } from 'everlight-engine/result'
import { span } from './span'

export function unwrap<T>(r: Result<T>): T {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}

export const hoseSection = {
  id: 'span',
  sites: { input: 'section' },
  params: { travel: { input: 'travel' }, width: { input: 'width' } },
  directions: { kind: 'surface' },
} as const

/** The same recipe can be saved as JSON, then linked for either orientation. */
export function hoseSource(): animation.AnimationSource {
  const result = morph.offset(hoseSection, span, { input: 'surface' })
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
export function hose(axis: 0 | 2 = 0, segments = 16, radius = 0.05) {
  const centers = Array.from({ length: 9 }, (_, k): [number, number, number] => {
    const y = 0.35 * Math.sin((Math.PI * k) / 8)
    return axis === 0 ? [k / 4, y, 0] : [0, y, k / 4]
  })
  const tube = operation.geometry.tube(centers, radius, segments)
  const surface = unwrap(operation.execute(unwrap(operation.compile(tube)), {}))
  const inputs = { k: z.number().int() }
  const { k } = operation.inputs(inputs)
  const { smoothstep, absolute, subtract } = operation.math
  const column = (expr: operation.Operation<number>) =>
    unwrap(operation.compile(expr, { inputs })).document
  const layout: Layout = {
    address: { kind: 'stations', centers, radius: radius * 1.2 },
    fields: {
      carry: column(smoothstep(1, 7, k)),
      wall: column(smoothstep(0, 3, subtract(3, absolute(subtract(k, 4))))),
    },
  }
  const sites = unwrap(morph.sites(surface, layout))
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

/** Capture one extended hose pose and replay it as a weighted target on the original tube. */
export function hosePreset(weight = 1) {
  const model = hose()
  try {
    const extended = model.frame(0.4, 0.9)
    const target = unwrap(morph.capture('extended', model.surface, extended))
    return deform.morph([target], [weight], model.surface)
  } finally {
    model.session.dispose()
  }
}

/** A seamless ten-second loop. Only input values change, the plan stays linked. */
export function controls(seconds: number) {
  const t = seconds % 10
  const ramp = (a: number, b: number) => smooth((t - a) / (b - a))
  const pull = ramp(0.45, 3.25) - ramp(4.2, 6.9)
  const press = ramp(4.2, 6.85) - ramp(7.35, 9.6)
  return {
    distance: 0.62 * pull - 0.26 * press,
    width: 1 - 0.43 * pull + 0.56 * press,
    lift: 0.34 * pull + 0.18 * press,
  }
}
