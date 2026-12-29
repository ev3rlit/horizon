import type { MaterialDefinition } from '@everlight/rendering/material'

// These helpers only write public function calls. A saved graph has no dependency on this module.
export const ref = (ref: string, port = 'value') => ({ ref, port })
export const arg = (arg: string) => ({ arg })
export const call = (
  name: string,
  as: string,
  options: Record<string, unknown>,
): {
  use: string
  options: Record<string, unknown> & { as: string }
} => ({
  use: name + '@1',
  options: { as, ...options },
})
export const math = (as: string, op: string, left: unknown, right: unknown) =>
  call('combine', as, { op, left, right })
export const scale = (as: string, from: unknown, low: unknown, high: unknown) =>
  call('remap', as, { from, source: [0, 1], target: [low, high] })
export const smooth = (as: string, from: unknown, low: unknown, high: unknown) =>
  call('smooth', as, { from, low, high })
export const blend = (as: string, base: unknown, top: unknown, opacity: unknown) =>
  call('blend', as, { base, top, opacity, mode: 'alpha' })
export const number = (unit: string, min: number, max: number, value?: number) => ({
  kind: 'number' as const,
  unit,
  min,
  max,
  ...(value === undefined ? {} : { default: value }),
})
export const seedPort = number('seed', 0, 1e6, 7)
const size = number('m', 1e-5, 1e5)
const ratio = number('ratio', 0, 1)
const point = { kind: 'point', unit: 'm' } as const
const field = { kind: 'field', unit: 'ratio' } as const
type Call = ReturnType<typeof call>
type Inputs = MaterialDefinition['inputs']

function pattern(
  role: string,
  extra: Inputs,
  compose: Call[],
  fill: ReturnType<typeof ref>,
  profile: ReturnType<typeof ref>,
  local?: ReturnType<typeof ref>,
): MaterialDefinition {
  return {
    use: 'motif.' + role + '@2',
    inputs: { at: point, pitchM: size, seed: seedPort, ...extra },
    body: { version: 1, compose },
    outputs: { fill, profile, ...(local && { local }) },
  }
}
const at = arg('at')
const seed = arg('seed')
const sizeM = arg('pitchM')
const fine = arg('fineM')
const carrier = { at, seed, sizeM }
export const noise = (as: string, at: unknown, sizeM: unknown, seedOffset: number, octaves = 3) =>
  call('noise', as, {
    at,
    seed,
    sizeM,
    seedOffset,
    octaves,
    basis: 'gradient',
    gain: 0.48,
    lacunarity: 2.07,
  })

function distort(drift: number) {
  return [
    noise('drift', at, arg('driftM'), drift),
    call('distance', 'bend', { from: ref('drift'), scaleM: arg('bendM') }),
    noise('lateral', at, arg('driftM'), drift + 187, 2),
    math('shear', 'multiply', ref('lateral'), 0.46),
    call('distance', 'side', { from: ref('shear'), scaleM: arg('bendM') }),
    call('warp', 'bent', { at, offsetM: [ref('bend'), ref('side'), 0] }),
  ]
}
const warped = { driftM: size, bendM: number('m', 0, 1e5) }

const grain = pattern(
  'grain',
  { ...warped, fineM: size, density: ratio },
  [
    ...distort(103),
    call('cells', 'grains', { ...carrier, at: ref('bent'), jitter: 1, salt: 5 }),
    scale('radius', ref('grains', 'random'), 0.14, arg('density')),
    smooth('cluster', ref('lateral'), -0.43, 0.5),
    scale('packing', ref('cluster'), 0.58, 1.19),
    math('radii', 'multiply', ref('radius'), ref('packing')),
    math('fromEdge', 'subtract', ref('grains', 'distance'), ref('radii')),
    smooth('round', ref('fromEdge'), 0.06, -0.13),
    call('scatter', 'fines', { at, seed, sizeM: fine, jitter: 0.92, density: 0.55, radius: 0.29 }),
    math('dust', 'multiply', ref('fines', 'mask'), 0.33),
    math('cover', 'maximum', ref('round'), ref('dust')),
    blend('dome', ref('round'), ref('grains', 'facet'), 0.23),
    blend('cap', ref('dome'), ref('cover'), 0.19),
  ],
  ref('cover'),
  ref('cap'),
)

const patch = pattern(
  'patch',
  { reach: number('ratio', -1, 1) },
  [
    noise('field', at, sizeM, 41, 4),
    call('levels', 'body', { from: ref('field'), black: -0.7, white: 0.7, gamma: 1.2 }),
    math('edge', 'subtract', ref('field'), arg('reach')),
    smooth('cover', ref('edge'), -0.15, 0.12),
  ],
  ref('cover'),
  ref('body'),
)

const fissure = pattern(
  'fissure',
  { ...warped, fineM: size, aperture: ratio },
  [
    ...distort(31),
    call('cells', 'plates', { at: ref('bent'), sizeM, seed, jitter: 1, salt: 1 }),
    smooth('fault', ref('plates', 'edge'), arg('aperture'), 0),
    call('cells', 'branches', { at: ref('bent'), sizeM: fine, seed, jitter: 0.66, salt: 9 }),
    smooth('hair', ref('branches', 'edge'), 0.07, 0),
    smooth('zone', ref('plates', 'edge'), 0.31, 0.02),
    smooth('weather', ref('lateral'), -0.34, 0.24),
    math('branch', 'multiply', ref('hair'), ref('zone')),
    math('twig', 'multiply', ref('branch'), ref('weather')),
    math('network', 'maximum', ref('twig'), ref('fault')),
    call('power', 'channel', { from: ref('network'), exponent: 0.63 }),
  ],
  ref('network'),
  ref('channel'),
)

const band = pattern(
  'band',
  { ...warped, share: ratio },
  [
    ...distort(53),
    call('stripes', 'lines', { ...carrier, at: ref('bent'), share: arg('share'), angle: 0 }),
    call('repeat', 'cycle', { at: ref('bent'), periodM: [sizeM, sizeM] }),
    call('axis', 'phase', { at: ref('cycle'), axis: 'x', scaleM: sizeM }),
    call('curve', 'ridge', {
      from: ref('phase'),
      points: [
        [-0.5, 0],
        [-0.22, 0.61],
        [0, 1],
        [0.22, 0.61],
        [0.5, 0],
      ],
    }),
    blend('crest', ref('ridge'), ref('lines', 'lineId'), 0.1),
  ],
  ref('lines', 'mask'),
  ref('crest'),
  ref('cycle'),
)

const strand = pattern(
  'strand',
  { fineM: size, share: ratio },
  [
    call('transform', 'bundle', { at, angle: 0, offsetM: [0, 0], scale: [1, 0.14] }),
    noise('tangle', ref('bundle'), sizeM, 92, 2),
    call('distance', 'drift', { from: ref('tangle'), scaleM: fine }),
    call('warp', 'fibres', { at, offsetM: [ref('drift'), 0, 0] }),
    call('stripes', 'yarn', { ...carrier, at: ref('fibres'), angle: 0, share: arg('share') }),
    noise('ends', ref('bundle'), fine, 78, 2),
    smooth('length', ref('ends'), -0.52, 0.11),
    math('cover', 'multiply', ref('length'), ref('yarn', 'mask')),
    blend('twist', ref('length'), ref('yarn', 'lineId'), 0.25),
  ],
  ref('cover'),
  ref('twist'),
)

const weave = pattern(
  'weave',
  { lift: ratio },
  [
    call('weavePattern', 'crossings', { ...carrier, lift: arg('lift') }),
    blend('thread', ref('crossings', 'weft'), ref('crossings', 'warp'), ref('crossings', 'over')),
    smooth('cover', ref('thread'), 0.36, 0.69),
    call('repeat', 'loop', { at, periodM: [sizeM, sizeM] }),
  ],
  ref('cover'),
  ref('crossings', 'relief'),
  ref('loop'),
)

const growth = pattern(
  'growth',
  { ...warped, fineM: size, share: ratio },
  [
    call('transform', 'trunk', { at, scale: [1, 0.22], angle: 0, offsetM: [0, 0] }),
    noise('turn', ref('trunk'), arg('driftM'), 72, 3),
    call('distance', 'curvature', { from: ref('turn'), scaleM: arg('bendM') }),
    call('warp', 'section', { at: ref('trunk'), offsetM: [ref('curvature'), 0, 0] }),
    call('stripes', 'rings', { at: ref('section'), sizeM, seed, angle: 0, share: arg('share') }),
    noise('vessels', ref('section'), fine, 89, 2),
    smooth('fibres', ref('vessels'), -0.63, 0.62),
    blend('latewood', ref('rings', 'mask'), ref('rings', 'lineId'), 0.34),
    smooth('pore', ref('vessels'), -0.25, -0.58),
    math('vessel', 'multiply', ref('pore'), ref('latewood')),
    blend('ringCut', ref('latewood'), ref('fibres'), 0.51),
    math('eroded', 'subtract', ref('ringCut'), ref('vessel')),
    scale('cut', ref('eroded'), 0, 1),
  ],
  ref('latewood'),
  ref('cut'),
  ref('section'),
)

const vein = pattern(
  'vein',
  { ...warped, fineM: size, share: ratio },
  [
    ...distort(75),
    call('stripes', 'stem', { ...carrier, at: ref('bent'), angle: 0, share: arg('share') }),
    call('stripes', 'fork', { at: ref('bent'), seed, sizeM: fine, angle: 0.57, share: 0.053 }),
    call('stripes', 'zone', { ...carrier, at: ref('bent'), angle: 0, share: 0.54 }),
    math('twigs', 'multiply', ref('fork', 'mask'), ref('zone', 'mask')),
    math('vein', 'maximum', ref('stem', 'mask'), ref('twigs')),
    blend('depth', ref('stem', 'mask'), ref('fork', 'lineId'), 0.27),
  ],
  ref('vein'),
  ref('depth'),
)

const pool = pattern(
  'pool',
  { bed: field, level: ratio },
  [
    noise('waterline', at, sizeM, 87),
    math('margin', 'multiply', ref('waterline'), 0.19),
    math('height', 'add', ref('margin'), arg('bed')),
    math('head', 'subtract', arg('level'), ref('height')),
    smooth('flood', ref('head'), -0.04, 0.07),
    smooth('depth', ref('head'), 0, 0.55),
  ],
  ref('flood'),
  ref('depth'),
)

const joint = pattern(
  'joint',
  { heightM: size, gapM: size, bevelM: size, chipM: size, shift: ratio },
  [
    call('brickPattern', 'block', {
      at,
      seed,
      widthM: sizeM,
      heightM: arg('heightM'),
      shift: arg('shift'),
      mortarM: arg('gapM'),
      bevelM: arg('bevelM'),
      chipM: arg('chipM'),
    }),
    scale('shade', ref('block', 'cellId'), 0.57, 1),
    math('bed', 'multiply', ref('block', 'brick'), ref('shade')),
    call('tileSampler', 'face', {
      at,
      seed,
      widthM: sizeM,
      heightM: arg('heightM'),
      jitter: 0,
      variation: 0,
    }),
  ],
  ref('block', 'brick'),
  ref('bed'),
  ref('face', 'point'),
)

// Two rectangular lattices form a right-angle herringbone. For each row j,
// horizontal dominoes start where (i-j) mod 4 = 0, vertical ones where it is 3.
// The basket bond packs two parallel dominoes in each alternating 2x2 square.
function fittedBond(kind: 'herringbone' | 'basket') {
  const compose: Call[] = []
  for (const axis of ['x', 'y']) {
    compose.push(
      call('axis', axis + 'Unit', { at, axis, scaleM: sizeM }),
      call('axis', axis + 'Base', { at, axis, scaleM: 1 }),
      math(axis + 'Delta', 'subtract', ref(axis + 'Unit'), ref(axis + 'Base')),
      call('distance', axis + 'Offset', { from: ref(axis + 'Delta'), scaleM: 1 }),
    )
  }
  compose.push(
    call('warp', 'units', { at, offsetM: [ref('xOffset'), ref('yOffset'), 0] }),
    call('repeat', 'grid', { at: ref('units'), periodM: [4, 4] }),
  )
  const pieces: { x: number; y: number; vertical: boolean }[] = []
  const add = (x: number, y: number, vertical: boolean) => {
    pieces.push({ x: x - 2, y: y - 2, vertical })
    if (x === 4) pieces.push({ x: -2, y: y - 2, vertical })
    if (y === 4) pieces.push({ x: x - 2, y: -2, vertical })
  }
  for (let i = 0; i < 4; i++) {
    if (kind === 'herringbone') {
      add(i + 1, i + 0.5, false)
      add(i + 0.5, ((i + 1) % 4) + 1, true)
    } else {
      add(i < 2 ? 1 : 3, i + 0.5, false)
      add(i + 0.5, i < 2 ? 3 : 1, true)
    }
  }
  let prior
  for (const [i, p] of pieces.entries()) {
    const name = 'piece' + i
    compose.push(
      call('shape', name, {
        at: ref('grid'),
        shape: 'box',
        centerM: [p.x, p.y],
        widthM: p.vertical ? 0.938 : 1.938,
        heightM: p.vertical ? 1.938 : 0.938,
      }),
    )
    if (prior) compose.push(math('union' + i, 'maximum', prior, ref(name, 'mask')))
    prior = i ? ref('union' + i) : ref(name, 'mask')
  }
  compose.push(
    noise('age', at, sizeM, 37, 2),
    smooth('shade', ref('age'), -0.9, 0.9),
    scale('tone', ref('shade'), 0.68, 1),
    math('profile', 'multiply', prior, ref('tone')),
    call('repeat', 'local', { at, periodM: [sizeM, sizeM] }),
  )
  return pattern(kind, {}, compose, prior!, ref('profile'), ref('local'))
}

export const patterns = {
  grain,
  patch,
  fissure,
  band,
  strand,
  weave,
  growth,
  vein,
  pool,
  joint,
  basket: fittedBond('basket'),
  herringbone: fittedBond('herringbone'),
}
