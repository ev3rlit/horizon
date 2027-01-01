import { shadingModel } from './contract'
import { field, slopeOf } from './field'
import {
  fieldNode,
  literal,
  node,
  toColor,
  toField,
  vector,
  whole,
  within,
  lay,
  type Color,
  type ColorLike,
  type Field,
  type FieldLike,
  type Mapping,
  type Node,
  type Point,
  type Slope,
  type Surface,
} from './node'
import { point, size } from './point'

const values = { uses: ['field.values'] }
const matter = { uses: ['field.matter'] }
const textures = { uses: ['field.mappings'] }

// ---------------------------------------------------------------- colour

const toLinear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)

/** Linear colours. */
export const color = {
  rgb: (r: number, g: number, b: number): Color => toColor([r, g, b]),
  /** A colour as image editors write it: sRGB, such as `#8a7f6d`. */
  hex(text: string): Color {
    const digits = /^#([0-9a-f]{6})$/i.exec(text)?.[1]
    const bits = within(digits ? parseInt(digits, 16) : NaN, 'color', 0, 0xffffff)
    return toColor(
      [bits >> 16, (bits >> 8) & 255, bits & 255].map((v) => toLinear(v / 255)) as [
        number,
        number,
        number,
      ],
    )
  },
  /** Colours at rising values of a field, blended in between. */
  ramp(x: FieldLike, stops: readonly (readonly [at: number, color: ColorLike])[]): Color {
    const source = toField(x)
    return stops.slice(1).reduce<Color>((before, [at, next], i) => {
      const from = stops[i][0]
      const part = within(at - from, 'stops', 1e-6, 1e9)
      return node(
        'color',
        `mix($0, $1, saturate((($2).value - ${literal(from)}) / ${literal(part)}))`,
        [before, toColor(next), source],
        { ...values, op: 'ramp', literals: [from, part] },
      )
    }, toColor(stops[0][1]))
  },
  mix: (a: ColorLike, b: ColorLike, t: FieldLike): Color =>
    node('color', 'mix($0, $1, saturate(($2).value))', [toColor(a), toColor(b), toField(t)], {
      ...values,
      op: 'colorMix',
    }),
  multiply: (a: ColorLike, b: ColorLike): Color =>
    node('color', '($0 * $1)', [toColor(a), toColor(b)], { op: 'colorMultiply' }),
  /** Makes a colour darker or brighter by a factor. */
  scale: (a: ColorLike, k: FieldLike): Color =>
    node('color', '($0 * max(($1).value, 0.0))', [toColor(a), toField(k)], { ...values, op: 'scale' }),
  /** The base colour that the world gives this surface. */
  surface: (): Color => node('color', 'field_tint(input)', [], { uses: ['field.readings'] }),
  vertex: (): Color => node('color', 'input.color.rgb'),
} as const

// ---------------------------------------------------------------- slopes and textures

/** Tilts of a surface. They add up like heights do, whatever frame they came from. */
export const slope = {
  /** The tilt of a relief that is `depth` metres high per unit of the field. */
  of: (relief: Field, depth: number): Slope =>
    node('slope', `slope_of($0, ${literal(depth, 'depth')})`, [relief], {
      ...values,
      op: 'slope',
      literals: [depth],
    }),
  add: (first: Slope, ...others: readonly Slope[]): Slope =>
    others.reduce(
      (sum, item) => node('slope', 'slope_add($0, $1)', [sum, item], { ...values, op: 'field_add' }),
      first,
    ),
  scale: (a: Slope, k: FieldLike): Slope =>
    node('slope', 'slope_scale($0, $1)', [a, toField(k)], { ...values, op: 'slopeScale' }),
  /** Lays a detail over a relief, so that it turns with it (reoriented normal mapping). */
  over: (below: Slope, detail: Slope): Slope =>
    node('slope', 'slope_over(input.normal, $0, $1)', [below, detail], { ...values, op: 'over' }),
} as const

/** Ways to lay the textures of a surface over it. */
export const mapping = {
  uv(
    options: Readonly<{
      scale?: number | readonly [number, number]
      offset?: readonly [number, number]
    }> = {},
  ): Mapping {
    const { scale = 1, offset = [0, 0] } = options
    const both = typeof scale === 'number' ? [scale, scale] : scale
    return node(
      'mapping',
      `taps_uv(input, ${vector(both, 'scale')}, ${vector(offset, 'offset')}, pixel)`,
      [],
      {
        ...textures,
        derives: true,
      },
    )
  },
  /** Looks along one axis of a point. `size` is what one repeat of the texture measures, m. */
  planar: (options: Readonly<{ size: number; axis?: 'x' | 'y' | 'z'; at?: Point }>): Mapping =>
    node(
      'mapping',
      `taps_planar(input, $0, ${'xyz'.indexOf(options.axis ?? 'y')}, ${size(options.size)})`,
      [options.at ?? point.world()],
      { ...textures, derives: true },
    ),
  /** Looks along all three axes and blends by how much the surface faces each of them. */
  triplanar(options: Readonly<{ size: number; sharpness?: number; at?: Point }>): Mapping {
    const sharpness = literal(within(options.sharpness ?? 4, 'sharpness', 1, 64))
    const code = `taps_triplanar(input, $0, ${size(options.size)}, ${sharpness})`
    return node('mapping', code, [options.at ?? point.world()], { ...textures, derives: true })
  },
  /** Hides the repetition of `uv` or `planar`: patches of the texture are shown shifted, and turned
   * by up to `turning` of half a turn. `patches` is how many fit into one repeat. */
  stochastic(
    from: Mapping,
    options: Readonly<{ patches?: number; sharpness?: number; turning?: number }> = {},
  ): Mapping {
    if (from.code.startsWith('taps_triplanar') || from.code.startsWith('taps_stochastic'))
      within(NaN, 'mapping.stochastic needs mapping.uv or mapping.planar, one plane at a time', 0, 0)
    const { patches = 3, sharpness = 6, turning = 0 } = options
    const numbers = [
      literal(whole(patches, 'patches', 1, 64)),
      literal(within(sharpness, 'sharpness', 1, 64)),
      literal(within(turning, 'turning', 0, 1)),
    ]
    return node('mapping', `taps_stochastic($0, ${numbers.join(', ')})`, [from], textures)
  },
  /** Shifts `uv` or `planar` to where the line of sight meets the height texture, which reaches
   * `depth` metres below the mesh. `steps` bounds the search; a steep view takes a quarter. */
  parallax(from: Mapping, options: Readonly<{ depth: number; steps?: number }>): Mapping {
    const numbers = [
      literal(within(options.depth, 'depth', 0, 10)),
      whole(options.steps ?? 32, 'steps', 4, 256),
    ]
    return node('mapping', `taps_parallax(input, $0, ${numbers.join(', ')}, pixel)`, [from], textures)
  },
} as const

const roles = {
  baseColor: 0,
  normal: 1,
  metallicRoughness: 2,
  occlusion: 3,
  emissive: 4,
  height: 5,
} as const

/** What the textures of a surface show. The world names them in `Surface.textures`; a surface
 * without one gives `missing`. */
export const texture = {
  color: (
    role: 'baseColor' | 'emissive',
    at: Mapping = mapping.uv(),
    missing: readonly [number, number, number] = [1, 1, 1],
  ): Color =>
    node(
      'color',
      `taps_color($0, tap_layer(input, ${roles[role]}u), vec4f(${vector(missing, 'missing')}, 1.0)).rgb`,
      [at],
      textures,
    ),
  /** The opacity in the base colour. */
  alpha: (at: Mapping = mapping.uv(), missing = 1): Field =>
    fieldNode(
      `field_constant(taps_color($0, tap_layer(input, 0u), vec4f(${literal(missing)})).a)`,
      [at],
      textures,
    ),
  /** One channel. glTF keeps occlusion in r, roughness in g and metallic in b. */
  channel: (
    role: 'metallicRoughness' | 'occlusion' | 'height',
    channel: 'r' | 'g' | 'b' | 'a',
    at: Mapping = mapping.uv(),
    missing = 1,
  ): Field =>
    fieldNode(
      `field_constant(taps_data($0, tap_layer(input, ${roles[role]}u), vec4f(${literal(missing)})).${channel})`,
      [at],
      textures,
    ),
  /** The height with its gradient, for a relief. It takes three samples instead of one. */
  height: (at: Mapping = mapping.uv(), missing = 0.5): Field =>
    fieldNode(`taps_field($0, tap_layer(input, 5u), 0, ${literal(missing)})`, [at], textures),
  /** The normal map. */
  slope: (at: Mapping = mapping.uv()): Slope => node('slope', 'taps_slope(input, $0)', [at], textures),
} as const

// ---------------------------------------------------------------- shading models

/** How a surface answers light beyond colour, metallic and roughness. */
export type Shading = Readonly<{
  model: keyof typeof shadingModel
  amount: FieldLike
  second?: FieldLike
  grain?: Node<'color'>
}>
export const shading = {
  standard: (): Shading => ({ model: 'standard', amount: 0 }),
  /** A thin smooth layer over the surface. The G-buffer keeps 16 steps of each. */
  clearCoat: (weight: FieldLike = 1, roughness: FieldLike = 0.05): Shading => ({
    model: 'clearCoat',
    amount: weight,
    second: roughness,
  }),
  /** Grooves along a direction. The G-buffer keeps four strengths and 64 directions. */
  anisotropic: (
    strength: FieldLike = 0.75,
    along: 'u' | 'v' | Readonly<{ axis: 'x' | 'y' | 'z'; at: Point }> = 'u',
  ): Shading => ({
    model: 'anisotropic',
    amount: strength,
    grain:
      typeof along === 'string'
        ? node('color', along === 'u' ? 'input.tangent.xyz' : 'cross(input.normal, input.tangent.xyz)')
        : node('color', `($0).turn[${'xyz'.indexOf(along.axis)}]`, [along.at]),
  }),
  /** Light that scatters inside and comes out nearby. */
  subsurface: (share: FieldLike = 0.5): Shading => ({ model: 'subsurface', amount: share }),
  /** A thin sheet that lets a share of the light through. */
  thin: (share: FieldLike = 0.5): Shading => ({ model: 'thin', amount: share }),
} as const

// ---------------------------------------------------------------- surfaces

export type SurfaceProperties = Readonly<{
  color?: ColorLike
  roughness?: FieldLike
  metallic?: FieldLike
  /** Share of ambient light that arrives. */
  occlusion?: FieldLike
  /** cd/m^2 */
  emissive?: ColorLike
  /** Coverage. A material that sets it is cut out where it is below 0.5. */
  alpha?: FieldLike
  shading?: Shading
  /** How little a temporal filter may trust its history here, for things that change in place. */
  reactive?: FieldLike
}>

function apply(from: Surface, properties: SurfaceProperties): Surface {
  const step = (made: Surface, op: string, code: string, args: readonly Node[], role?: Node['role']) =>
    node('surface', code, [made, ...args], {
      ...matter,
      op,
      ...(role && { role }),
      ...(op === 'shade' && model && { literals: [shadingModel[model.model]] }),
    })
  const {
    color: paint,
    roughness,
    metallic,
    occlusion,
    emissive,
    alpha,
    reactive,
    shading: model,
  } = properties
  let made = from
  if (paint) made = step(made, 'paint', 'matter_paint($0, $1)', [toColor(paint)])
  if (roughness !== undefined)
    made = step(made, 'polish', 'matter_polish($0, ($1).value)', [toField(roughness)])
  if (metallic !== undefined)
    made = step(made, 'metal', 'matter_metal($0, ($1).value)', [toField(metallic)])
  if (occlusion !== undefined)
    made = step(made, 'occlude', 'matter_occlude($0, ($1).value)', [toField(occlusion)])
  if (emissive) made = step(made, 'emit', 'matter_emit($0, $1)', [toColor(emissive)], 'emits')
  if (alpha !== undefined)
    made = step(made, 'cut', 'matter_cut($0, ($1).value)', [toField(alpha)], 'cuts')
  if (reactive !== undefined)
    made = step(made, 'react', 'matter_react($0, ($1).value)', [toField(reactive)])
  if (model)
    made = step(
      made,
      'shade',
      `matter_shade($0, ${shadingModel[model.model]}u, ($1).value, ($2).value, $3)`,
      [toField(model.amount), toField(model.second ?? 0), model.grain ?? toColor([0, 0, 0])],
    )
  return made
}

/** One layer: a surface and where it lies on the surface below. */
export type Layer = Readonly<{
  top: Surface
  share: Field
  softness: number
  follow: number
  rise: number
}>
/** Declares a layer for `surface.layers`. Its mask may ask about the surface below through
 * `surface.below()`. Without a mask it covers everything. */
export function layer(
  top: Surface,
  share: FieldLike = 1,
  options: Readonly<{
    /** Width of the border as a share of both reliefs together. */
    softness?: number
    /** How much of the relief below still shows in the layer: 0 buries it, 1 is a thin coat. */
    follow?: number
    /** Thickness that shows as a rounded lip at the border, m. */
    rise?: number
  }> = {},
): Layer {
  const { softness = 0.25, follow = 0.5, rise = 0 } = options
  return {
    top,
    share: toField(share),
    softness: within(softness, 'softness', 0.001, 10),
    follow: within(follow, 'follow', 0, 1),
    rise: within(rise, 'rise', 0, 100),
  }
}

const reading = (op: string, code: string, of: Surface): Field =>
  fieldNode(code, [of], { ...matter, op })

/** Surfaces: everything that light needs to know, plus the relief by which layers meet. The
 * result of each of these can be used wherever a surface is expected. */
export const surface = {
  /** Makes a surface from its properties. */
  of(
    properties: SurfaceProperties &
      Readonly<{
        /** Height from 0 at the lowest to 1 at the highest place. It bends the normal, and layers
         * fill its low places first. */
        relief?: FieldLike
        /** What the relief measures from 0 to 1, m. */
        depth?: number
        /** More tilt, for example from a normal map. */
        slope?: Slope
      }> = {},
  ): Surface {
    const { relief = 0.5, depth = 0, slope: tilt, color: paint = [0.5, 0.5, 0.5], ...rest } = properties
    const { roughness = 0.5, metallic = 0, ...more } = rest
    const base = node(
      'surface',
      `matter_of($0, ($1).value, ($2).value, $3, ${literal(within(depth, 'depth', 0, 1000))}, $4)`,
      [
        toColor(paint),
        toField(roughness),
        toField(metallic),
        toField(relief),
        tilt ?? node('slope', 'Slope(vec3f(0.0), 0.0)', [], { ...values, op: 'zero' }),
      ],
      { ...matter, op: 'surface', literals: [depth] },
    )
    return apply(base, more)
  },
  /** The glTF metallic-roughness surface of the world's table, with any mapping. */
  standard(options: Readonly<{ mapping?: Mapping; depth?: number }> = {}): Surface {
    const { mapping: at = mapping.uv(), depth = 0.02 } = options
    const row = (name: string) =>
      fieldNode(`field_constant(field_surfaces[input.surface].${name})`, [], {
        uses: ['field.readings'],
      })
    const times = (a: Field, b: Field) => fieldNode('field_multiply($0, $1)', [a, b], values)
    return surface.of({
      color: color.multiply(
        color.multiply(color.surface(), color.vertex()),
        texture.color('baseColor', at),
      ),
      roughness: times(row('roughness'), texture.channel('metallicRoughness', 'g', at)),
      metallic: times(row('metallic'), texture.channel('metallicRoughness', 'b', at)),
      occlusion: fieldNode(
        'field_mix(field_constant(1.0), $0, $1)',
        [texture.channel('occlusion', 'r', at), row('occlusion')],
        values,
      ),
      // The normal map already holds the tilt of the height, so only its level counts here.
      relief: fieldNode('field_constant(($0).value)', [texture.channel('height', 'r', at, 0.5)], values),
      depth,
      slope: texture.slope(at),
    })
  },
  /** The surface that a layer lies on. It has a meaning only inside of `layer`. */
  below: (): Surface => node('surface', 'below', [], { role: 'below' }),
  /** Changes some properties and keeps the others. */
  with: (from: Surface, properties: SurfaceProperties): Surface => apply(from, properties),
  /** Lays layers over a surface, one after the other. */
  layers: (base: Surface, ...over: readonly Layer[]): Surface =>
    over.reduce<Surface>((below, { top, share, softness, follow, rise }) => {
      const numbers = [softness, follow, rise].map((value) => literal(value)).join(', ')
      return node(
        'surface',
        `matter_cover(input, $0, $1, $2, ${numbers}, pixel)`,
        [below, lay(top, below), lay(share, below)],
        { ...matter, op: 'cover', literals: [softness, follow, rise] },
      )
    }, base),
  /** Rescale the complete stack about its neutral plane, then add a signed height field.
   * A mask of 0.5 is neutral. Derivatives and unresolved slope variance follow the same
   * transform. Extra headroom preserves the absolute datum without clipping thin deposits. */
  displace(
    from: Surface,
    amount: FieldLike,
    options: Readonly<{
      amplitudeM: number
      gain?: number
      datumM?: number
    }>,
  ): Surface {
    const amplitude = within(options.amplitudeM, 'amplitudeM', 0, 1000)
    const gain = within(options.gain ?? 1, 'gain', 0, 1000)
    const datum = within(options.datumM ?? 0, 'datumM', -1000, 1000)
    const coefficients = [gain, amplitude, datum]
    return node(
      'surface',
      `matter_displace($0, $1, ${coefficients.map((v) => literal(v)).join(', ')})`,
      [from, field.clamp(amount)],
      { ...matter, op: 'displace', literals: coefficients },
    )
  },
  /** Scale shading slope and unresolved variance without changing the measured height. */
  scaleSlope: (from: Surface, gain: FieldLike): Surface =>
    node('surface', 'matter_scale_slope($0, $1)', [from, toField(gain)], {
      ...matter,
      op: 'scaleSlope',
    }),
  /** Adds fine tilt that turns with the relief below it. */
  detail: (from: Surface, fine: Slope): Surface =>
    node('surface', 'matter_detail(input, $0, $1)', [from, fine], { ...matter, op: 'detail' }),
  /** Soaks a surface. Up to an amount of 0.5 water fills the pores, which darkens and smooths it;
   * beyond that it stands in the low places of level ground. `porosity` follows the roughness
   * when it is not given. */
  wet(from: Surface, amount: FieldLike, options: Readonly<{ porosity?: FieldLike }> = {}): Surface {
    const porosity =
      options.porosity ??
      fieldNode('field_linear($0, 0.3, 0.8)', [surface.roughness(from)], {
        ...values,
        op: 'linear',
        literals: [0.3, 0.8],
      })
    return node(
      'surface',
      'matter_wet(input, $0, ($1).value, ($2).value, vec3f(0.0, 1.0, 0.0), pixel)',
      [from, toField(amount), toField(porosity)],
      { ...matter, op: 'wet' },
    )
  },
  /** Lets something settle from above. `amount` 0 is nothing; as it grows it fills the low places
   * of level ground first, and at 1 it buries the relief wherever the mesh is less steep than
   * `steepest` degrees. */
  settle(
    from: Surface,
    top: Surface,
    amount: FieldLike,
    options: Readonly<{
      steepest?: number
      direction?: readonly [number, number, number]
      rise?: number
      follow?: number
    }> = {},
  ): Surface {
    const { steepest = 55, direction = [0, 1, 0], rise = 0, follow = 0.3 } = options
    // A thin cover shows every tilt below it, a thick one only the shape of the mesh.
    const cosine = fieldNode(
      'field_mix($0, $1, field_clamp($2, 0.0, 1.0))',
      [surface.facing(from, direction), field.facing(direction), toField(amount)],
      values,
    )
    const level = slopeOf(cosine, within(steepest, 'steepest', 5, 89) * 0.6, steepest)
    const share = fieldNode(
      'field_multiply(field_clamp($0, 0.0, 1.0), $1)',
      [toField(amount), level],
      values,
    )
    return surface.layers(from, layer(top, share, { rise, follow }))
  },

  color: (of: Surface): Color => node('color', '($0).color', [of], { ...matter, op: 'color' }),
  roughness: (of: Surface): Field => reading('roughness', 'field_constant(($0).roughness)', of),
  metallic: (of: Surface): Field => reading('metallic', 'field_constant(($0).metallic)', of),
  occlusion: (of: Surface): Field => reading('occlusion', 'field_constant(($0).occlusion)', of),
  wetness: (of: Surface): Field => reading('wetness', 'field_constant(($0).wetness)', of),
  /** Height from 0 to 1 within the relief of a surface, with its gradient. */
  relief: (of: Surface): Field => reading('relief', 'matter_relief($0)', of),
  /** Cosine of tilt relative to the local unperturbed normal, independent of world orientation. */
  normalCosine: (of: Surface): Field =>
    reading('normalCosine', 'field_constant(dot(input.normal, matter_normal(input, $0)))', of),
  /** Cosine between the normal of a surface with its relief and a direction. */
  facing: (of: Surface, direction: readonly [number, number, number] = [0, 1, 0]): Field =>
    fieldNode(
      `field_facing(matter_normal(input, $0), normalize(${vector(direction, 'direction')}))`,
      [of],
      { uses: ['field.matter', 'field.readings'] },
    ),
  /** How flat the look at a surface is: 0 from straight above, 1 along it. Fine fibres that stand
   * on a surface brighten its colour there. */
  grazing: (of: Surface): Field => fieldNode('field_constant(matter_grazing(input, $0))', [of], matter),
} as const
