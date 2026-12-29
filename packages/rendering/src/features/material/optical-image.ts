import { pass, read, write } from '../../ir/build'
import { fail } from '../../ir/fault'
import { within } from './node'
import { glassParameters } from '../glass'
import type { WaterQuery } from '../water/query'
import type { SurfaceState } from './runtime-state'
import { createRaster } from '../field/raster'
import { restoreMaterial, type MaterialTile } from './bake'
import {
  compileMaterialTransfer,
  type MaterialTransferInput,
  materialTransferSchema,
  type MaterialTransfer,
  type MaterialLightPath,
} from './optical-transfer'

type Motion =
  | { kind: 'density'; state: SurfaceState; cell: number; kgPerM3: number }
  | { kind: 'wave'; water: Pick<WaterQuery, 'height' | 'normal'>; x: number; z: number; floorM: number }
  | { kind: 'level'; levelM: number }

/** Binds a previously committed state to one region. The caller owns time and simulation.
 * Water world X,Y,Z becomes chart X,-Z,Y with the chart origin at the queried x,z. */
export function moveMaterialBoundary(
  spec: MaterialTransfer,
  region: string,
  sample: Motion,
): MaterialTransfer {
  const index = spec.regions.findIndex((r) => r.id === region)
  const source = spec.regions[index]
  const invalid = () =>
    fail(
      'material.domain',
      ['motion', region],
      'Expected a committed input for this boundary',
      {},
      'validation',
    )
  if (spec.motion !== sample.kind || !source) return invalid()
  const regions = [...spec.regions]
  if (sample.kind === 'level') {
    if (source.shape.kind !== 'sphere') return invalid()
    regions[index] = { ...source, shape: { ...source.shape, levelM: sample.levelM } }
  } else {
    if (source.shape.kind !== 'slab') return invalid()
    let { normal } = source.shape
    let centre = source.centerM,
      thicknessM: number
    if (sample.kind === 'wave') {
      const y = sample.water.height(sample.x, sample.z)
      if (y === null || y <= sample.floorM) return invalid()
      const [a, b, c] = sample.water.normal(sample.x, sample.z)
      normal = [a, -c, b]
      thicknessM = (y - sample.floorM) * b
      centre = [0, 0, (y + sample.floorM) / 2]
    } else {
      if (!Number.isInteger(sample.cell) || sample.state.amount.channels !== 1) return invalid()
      const density = within(sample.state.amount.data[sample.cell], 'density', 0, 1e12)
      thicknessM = density / within(sample.kgPerM3, 'kgPerM3', 1e-6, 1e9)
    }
    if (!thicknessM) regions.splice(index, 1)
    else regions[index] = { ...source, centerM: centre, shape: { ...source.shape, normal, thicknessM } }
  }
  return materialTransferSchema.parse({ ...spec, regions })
}

/** Provides the existing layeredGlass surface parameters only for equivalent clear,
 * constant-index sheets. Complex stacks retain their explicit path requirements. */
export function materialGlassParameters(spec: MaterialTransfer): readonly number[] {
  const [r] = spec.regions,
    m = r?.material
  if (
    spec.occluders?.length ||
    spec.layers.length ||
    spec.regions.length !== 1 ||
    r.shape.kind !== 'slab' ||
    (spec.roughness ?? 0) > 0.1 ||
    m.film?.thicknessNm ||
    m.extinction ||
    m.scatteringPerM?.some(Boolean) ||
    !m.ior.every((v) => v === m.ior[0])
  )
    return fail(
      'material.unsupported',
      ['regions'],
      'This transfer needs explicit boundary traversal',
      {},
      'validation',
    )
  return glassParameters({
    transmission: 1,
    thickness: r.shape.thicknessM,
    absorption: m.absorptionPerM ?? [0, 0, 0],
    ior: m.ior[0],
  })
}

type V = readonly [number, number, number]
type Texel = readonly [number, number, number, number]
type Projection = Readonly<{
  /** Distance along -Z to a planar backdrop, relative to the chart origin. */
  backgroundZM: number
  pixelM: number
  incidentXYM: readonly [number, number]
  reflection: V
  /** By default the input-side normal must agree with the planar screen.
   * For curved or crossing boundaries, allocate escapes by actual screen hit. */
  projection?: 'strict' | 'screen'
  /** Incoming spatially redistributed radiance at this receiver. */
  diffusion: V
  roughness: number
  coverage?: number
}>

/** Reads linear colour and exposed metal from a baked texel, keeping true coverage separate
 * from transmission. The same prepared interfaces serve all samples of the tile. */
export function materialTransferSampler(
  spec: MaterialTransfer,
  tile: MaterialTile,
  inputs?: import('./optical-mesh').MaterialCoverageInputs,
) {
  const trace = compileMaterialTransfer(spec, inputs)
  return (index: number, input: Omit<MaterialTransferInput, 'metallic' | 'albedo'> = {}) => {
    const sample = restoreMaterial(tile, index)
    const [r, g, b] = sample.color
    const paths = trace({ ...input, albedo: [r, g, b], metallic: sample.metallic })
    return { paths, coverage: sample.alpha, roughness: sample.displayRoughness, normal: sample.normal }
  }
}

/** Projects weighted spectral exits onto a planar background. One texel per channel
 * contains the projected offset (px), transmission and footprint radius (px). */
export function materialTransferPixel(paths: readonly MaterialLightPath[], p: Projection) {
  if (
    paths.length !== 3 ||
    paths.some((v, i) => v.wavelengthNm !== [650, 550, 430][i] || v.remaining > 0.005)
  )
    return fail(
      'material.unsupported',
      ['paths'],
      'Require all channels and a closed path budget',
      {},
      'validation',
    )
  const pixel = within(p.pixelM, 'pixelM', 1e-12, 1e8)
  const roughness = within(p.roughness, 'roughness', 0, 1)
  within(p.backgroundZM, 'backgroundZM', -1e8, 1e8)
  if (p.projection !== undefined && p.projection !== 'screen' && p.projection !== 'strict')
    fail('material.domain', ['projection'], 'Expected strict or screen projection.')
  const channel = paths.map((path, c): Texel => {
    let x = 0,
      y = 0,
      w = 0,
      r = 0
    for (const e of path.exits) {
      const t = (p.backgroundZM - e.atM[2]) / e.direction[2]
      if (!(t > 0 && Number.isFinite(t))) continue
      w += e.weight
      x += e.weight * (e.atM[0] + t * e.direction[0] - p.incidentXYM[0])
      y += e.weight * (e.atM[1] + t * e.direction[1] - p.incidentXYM[1])
      r += e.weight * t * roughness ** 2 * 0.25
    }
    if (
      w > path.reflected + path.transmitted + 1e-6 ||
      (p.projection !== 'screen' && Math.abs(w - path.transmitted) > 1e-6)
    )
      return fail(
        'material.unsupported',
        ['paths', c],
        'Exit missed the indicated backdrop',
        {},
        'validation',
      )
    return w ? [x / (w * pixel), y / (w * pixel), w, r / (w * pixel)] : [0, 0, 0, 0]
  })
  const light = paths.map(
    (path, i) =>
      (p.projection === 'screen'
        ? Math.max(0, path.reflected + path.transmitted - channel[i][2])
        : path.reflected) *
        within(p.reflection[i], 'reflection', 0, 1e12) +
      path.inScattered +
      within(p.diffusion[i], 'diffusion', 0, 1e12),
  )
  if (![...channel.flat(), ...light].every(Number.isFinite))
    return fail('material.domain', ['paths'], 'Invalid projected transfer', {}, 'validation')
  return {
    channel,
    light: [light[0], light[1], light[2], within(p.coverage ?? 1, 'coverage', 0, 1)] as Texel,
  }
}

/** Packs top-down display samples into four RGBA rasters for the existing field host.
 * Transfer offsets use the chart's positive Y axis until this conversion to screen rows. */
export function materialTransferMaps(
  width: number,
  height: number,
  pixels: readonly ReturnType<typeof materialTransferPixel>[],
  budgetBytes = 256 * 1024 * 1024,
) {
  if (
    ![width, height].every((n) => Number.isInteger(n) && n >= 2 && n <= 8192) ||
    pixels.length !== width * height
  )
    return fail(
      'material.domain',
      ['pixels'],
      'Expected a full rectangular transfer grid',
      {},
      'validation',
    )
  if (!Number.isSafeInteger(budgetBytes) || width * height * 64 > budgetBytes)
    return fail(
      'material.budget',
      ['budgetBytes'],
      'Transfer maps exceed the CPU allocation limit',
      { width, height, budgetBytes },
      'validation',
    )
  const grid = { columns: width, rows: height, origin: [0, 0] as const, spacing: 1 }
  const maps = Array.from({ length: 4 }, () => new Float32Array(width * height * 4))
  pixels.forEach(({ channel, light }, i) => {
    if (channel.length !== 3)
      fail('material.domain', ['pixels', i], 'Require three channels', {}, 'validation')
    channel.forEach(([x, y, w, r], c) =>
      maps[c].set([Math.round(x), Math.round(-y), w, Math.round(r)], 4 * i),
    )
    maps[3].set(light, 4 * i)
  })
  if (maps.some((data) => data.some((v) => !Number.isFinite(v) || Math.abs(v) > 65504)))
    return fail(
      'material.unsupported',
      ['pixels'],
      'Half-float transfer range exceeded',
      {},
      'validation',
    )
  return maps.map((data) => createRaster(grid, data, 4))
}

/** Resolves three projected channel textures and lighting against the current background.
 * Each exit is sampled once with a normalized five-tap kernel. All inputs share an extent. */
export function materialTransferPass(
  id: string,
  options: Readonly<{
    background: string
    channels: readonly [string, string, string]
    light: string
    output: string
  }>,
) {
  const statements = ['r', 'g', 'b'].map((c, i) => {
    const tex = 'light_path_' + i
    const centre = 'centre_' + c
    const radius = 'radius_' + c
    const taps = [
      'vec2i(0)',
      'vec2i(' + radius + ', 0)',
      'vec2i(-' + radius + ', 0)',
      'vec2i(0, ' + radius + ')',
      'vec2i(0, -' + radius + ')',
    ]
    const samples = taps.map(
      (offset, j) =>
        'textureLoad(backdrop, clamp(' +
        centre +
        ' + ' +
        offset +
        ', vec2i(0), edge), 0).' +
        c +
        ' * ' +
        (j === 0 ? '0.5' : '0.125'),
    )
    return (
      'let path_' +
      c +
      ' = textureLoad(' +
      tex +
      ', xy, 0);\n' +
      'let ' +
      centre +
      ' = xy + vec2i(round(path_' +
      c +
      '.xy));\n' +
      'let ' +
      radius +
      ' = i32(round(path_' +
      c +
      '.w));\n' +
      'let behind_' +
      c +
      ' = path_' +
      c +
      '.z * (' +
      samples.join(' + ') +
      ');'
    )
  })
  return pass.image(id, {
    reads: [
      read(options.background, { as: 'backdrop' }),
      read(options.light, { as: 'surface_light' }),
      ...options.channels.map((key, i) => read(key, { as: 'light_path_' + i })),
    ],
    writes: [write(options.output, { as: 'resolved_light' })],
    program: `fn kernel(id: vec3u) -> Out {
      let xy = vec2i(id.xy);
      let edge = vec2i(textureDimensions(backdrop, 0)) - vec2i(1);
      ${statements.join('\n')}
      let direct = textureLoad(surface_light, xy, 0);
      let uncovered = textureLoad(backdrop, xy, 0).rgb;
      return Out(vec4f(mix(uncovered, direct.rgb + vec3f(behind_r, behind_g, behind_b), direct.a), 1.0));
    }`,
  })
}
