import {
  materialTransferSchema,
  type MaterialTransfer,
  type MaterialDefinition,
} from '@everlight/rendering/material'
import { ref, arg, call, math, number, patterns, scale, blend } from './art-patterns'
import type { CatalogEntry } from './types'
import { samples, type Sample } from './extra-samples'

function select(id: string, variant?: string): Sample {
  if (!Object.hasOwn(samples, id)) throw new RangeError('Unknown extra material ' + id)
  const { base, states } = samples[id]
  const name = variant ?? Object.keys(states)[0]
  if (!Object.hasOwn(states, name)) throw new RangeError('Unknown state ' + id + '.' + name)
  return { ...base, ...states[name] }
}

/** Returns each independently editable processing state in declaration order. */
export function extraVariants(id: string): readonly string[] {
  if (!Object.hasOwn(samples, id)) throw new RangeError('Unknown extra material ' + id)
  return Object.keys(samples[id].states)
}

/** Returns a portable transfer experiment, including the external medium boundaries. */
export function extraOptics(id: string, variant?: string): MaterialTransfer {
  const s = select(id, variant)
  return materialTransferSchema.parse({
    version: 1,
    albedo: s.color,
    layers: s.layers ?? [],
    regions: s.regions ?? [],
    roughness: s.roughness,
    ...(s.motion ? { motion: s.motion } : {}),
  })
}

const seed = arg('seed')
const ratio = (value: number) => number('ratio', 0, 1, value)
const rotation = (angle: number) => number('rad', -Math.PI * 2, Math.PI * 2, angle)
const pitch = (m: number) => number('m', 0.00001, 1, m)

// Unlike a rectangular mortar joint, an unframed facet has an ungrouted edge and
// a plane-specific normal. The actual silhouette is in the optical boundary.
const facet: MaterialDefinition = {
  use: 'motif.facet@1',
  inputs: {
    at: { kind: 'point', unit: 'm' },
    pitchM: number('m', 0.00001, 1),
    seed: number('seed', 0, 999900, 7),
  },
  body: {
    version: 1,
    compose: [
      call('cells', 'cut', { at: arg('at'), sizeM: arg('pitchM'), seed, jitter: 0.25, salt: 3 }),
      call('smooth', 'joint', { from: ref('cut', 'edge'), low: 0.12, high: 0.004 }),
    ],
  },
  outputs: { fill: ref('joint'), profile: ref('cut', 'facet') },
}

function field(def: MaterialDefinition, as: string, sizeM: number, primary: boolean) {
  const at = ref(as + 'Frame')
  const inputs: Record<string, unknown> = {
    at,
    seed,
    pitchM: arg(primary ? 'pitchM' : 'detailM'),
    fineM: Math.max(0.00001, sizeM * 0.31),
    driftM: sizeM * 1.8,
    bendM: sizeM * 0.13,
    density: 0.52,
    reach: primary ? -0.035 : 0.08,
    aperture: 0.09,
    share: def === patterns.vein ? 0.076 : def === patterns.strand ? 0.065 : 0.4,
    bed: ref('primary', 'profile'),
    level: 0.51,
  }
  const options = Object.fromEntries(Object.keys(def.inputs).map((key) => [key, inputs[key]]))
  return [
    call('transform', at.ref, {
      scale: [1, 1],
      angle: arg(primary ? 'direction' : 'crossAngle'),
      offsetM: [sizeM * 0.43, sizeM * 0.81],
    }),
    { use: def.use, options: { as, ...options } },
  ]
}
const role = (id: string) => (id === 'joint' ? facet : patterns[id as keyof typeof patterns])
/** Builds only the requested X specimen as ordinary, editable public function calls. */
export function extraDefinitions(entry: CatalogEntry, variant?: string): readonly MaterialDefinition[] {
  const s = select(entry.id, variant)
  const states = extraVariants(entry.id)
  const use =
    !variant || variant === states[0] ? entry.use : entry.use.replace(/@1$/, '.' + variant + '@1')
  const { primary, secondary, join } = entry
  const controls: MaterialDefinition['inputs'] = {
    seed: number('seed', 0, 999900, 7),
    depthM: number('m', 0, 1, s.depthM),
    direction: rotation(s.angle ?? 0),
    crossAngle: rotation(s.secondAngle ?? 1.1),
    pitchM: pitch(s.pitch[0]),
    detailM: pitch(s.pitch[1]),
    roughness: ratio(s.roughness),
    detail: ratio(s.detail ?? 0.65),
    finish: ratio(s.finish ?? 0.4),
    ...Object.fromEntries((s.treatments ?? []).map((t) => [t.name, ratio(t.amount)])),
  }
  const motif = role(primary),
    ornament = role(secondary)
  const a = ref('primary', 'fill'),
    b = ref('secondary', 'fill')
  const compose = [
    ...field(motif, a.ref, s.pitch[0], true),
    ...field(ornament, b.ref, s.pitch[1], false),
    math('scaled', 'multiply', b, arg('detail')),
    math('feature', join === 'inside' ? 'multiply' : 'maximum', a, ref('scaled')),
    blend('detailShape', ref('primary', 'profile'), ref('secondary', 'profile'), arg('detail')),
    blend('relief', ref('detailShape'), ref('feature'), join === 'cut' ? 0.82 : 0.26),
    scale(
      'profile',
      ref('relief'),
      join === 'cut' ? 0.88 : join === 'inlay' ? 0.42 : 0.12,
      join === 'cut' ? 0.08 : join === 'inlay' ? 0.58 : 0.84,
    ),
    call('pigment', 'matrix', { dark: s.color, light: s.speck, mask: a }),
    call('surface', 'base', {
      color: ref('matrix'),
      roughness: arg('roughness'),
      metallic: s.metal ?? 0,
      relief: ref('profile'),
      depthM: arg('depthM'),
      occlusion: 1,
    }),
    call('surface', 'inclusion', {
      color: s.accent,
      roughness: s.accentRoughness,
      metallic: s.accentMetal ?? s.metal ?? 0,
      relief: ref('profile'),
      depthM: arg('depthM'),
      occlusion: 1,
    }),
    math('coverage', 'multiply', join === 'inside' ? ref('feature') : ref('scaled'), arg('finish')),
    call('coat', 'blend', {
      base: ref('base'),
      top: ref('inclusion'),
      share: ref('coverage'),
      follow: join === 'raise' ? 0.55 : 1,
      riseM: join === 'raise' ? s.depthM * 0.1 : 0,
    }),
  ]
  let previous = 'blend'
  for (const { name, op, sizeM, options } of s.treatments ?? []) {
    compose.push(
      call(op, name + 'Layer', { from: ref(previous), sizeM, seed, amount: arg(name), ...options }),
    )
    previous = name + 'Layer'
  }
  return [
    ...new Set([motif, ornament]),
    {
      use,
      inputs: controls,
      body: { version: 1, compose },
      outputs: { value: ref(previous), profile: ref('profile'), coverage: ref('coverage') },
    },
  ]
}
