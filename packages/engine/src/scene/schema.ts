import { z } from 'zod'
import { compose, type Part } from '../composition/dsl.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import { checkTree } from '../declarations.js'
import { id } from '../identifier.js'
import { modelSchema, type Model } from '../modeling/schema.js'
import { projectionSchema, type Projection, type ClipRange } from '../projection.js'
import { shaderSchema } from './shader.js'
import { signalSchema, type Signal, type Clock } from '../signals/schema.js'

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const triple = z.tuple([z.number(), z.number(), z.number()])
const positive = z.number().positive()
const placement = {
  id,
  parent: id.optional(),
  position: triple.optional(),
  rotation: triple.optional(),
  scale: z.tuple([positive, positive, positive]).optional(),
  visible: z.boolean().optional(),
}
const surface = {
  ...placement,
  geometry: id,
  material: id,
  castShadow: z.boolean().optional(),
  receiveShadow: z.boolean().optional(),
}
const shadow = z.strictObject({
  width: positive,
  height: positive,
  near: z.number().nonnegative(),
  far: positive,
  resolution: z.int().min(1).max(8192),
  bias: z.number().optional(),
  normalBias: z.number().optional(),
  radius: z.number().nonnegative().optional(),
})
const light = { ...placement, color, intensity: z.number().nonnegative() }
export const sceneNodeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('group'), ...placement }),
  z.strictObject({ kind: z.literal('mesh'), ...surface }),
  z.strictObject({
    kind: z.literal('instances'),
    ...surface,
    capacity: z.int().min(1).max(1_000_000),
    order: z.enum(['XYZ', 'YXZ']).optional(),
    overflow: z.enum(['reject', 'truncate']).optional(),
    colors: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal('directional'),
    ...light,
    target: id.optional(),
    shadow: shadow.optional(),
  }),
  z.strictObject({ kind: z.literal('hemisphere'), ...light, ground: color }),
  z.strictObject({
    kind: z.literal('camera'),
    ...placement,
    projection: projectionSchema,
    near: z.number().nonnegative(),
    far: positive,
  }),
])
const fraction = z.number().min(0).max(1)
export const pbrMaps = Object.freeze([
  'metalnessMap',
  'roughnessMap',
  'normalMap',
  'aoMap',
  'emissiveMap',
] as const)
const materialSchema = z.strictObject({
  kind: z.literal('material'),
  id,
  shading: z.enum(['lambert', 'unlit', 'pbr', 'custom']),
  shader: id.optional(),
  metalness: fraction.optional(),
  roughness: fraction.optional(),
  normalScale: z.tuple([z.number(), z.number()]).optional(),
  aoIntensity: fraction.optional(),
  emissiveIntensity: z.number().nonnegative().optional(),
  metalnessMap: id.optional(),
  roughnessMap: id.optional(),
  normalMap: id.optional(),
  aoMap: id.optional(),
  emissiveMap: id.optional(),
  color: color.optional(),
  vertexColors: z.boolean().optional(),
  emissive: color.optional(),
  doubleSided: z.boolean().optional(),
  opacity: z.number().min(0).max(1).optional(),
  blending: z.enum(['opaque', 'alpha', 'additive']).optional(),
  depthWrite: z.boolean().optional(),
  map: id.optional(),
  extension: id.optional(),
  textures: z.array(id).max(16).optional(),
})
const bindingSchema = z.strictObject({
  kind: z.literal('drive'),
  node: id,
  channel: z.enum(['x', 'y', 'z', 'rx', 'ry', 'rz', 'sx', 'sy', 'sz', 'visible']),
  signal: signalSchema,
})
const leaf = z.discriminatedUnion('kind', [
  ...sceneNodeSchema.options,
  shaderSchema,
  materialSchema,
  bindingSchema,
  z.strictObject({
    kind: z.literal('geometry'),
    id,
    model: modelSchema.optional(),
    flipV: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal('texture'),
    id,
    filter: z.enum(['nearest', 'linear']),
    colorSpace: z.enum(['linear', 'srgb']).optional(),
    magFilter: z.enum(['nearest', 'linear']).optional(),
  }),
  z.strictObject({ kind: z.literal('background'), color }),
])
export type SceneNode = z.infer<typeof sceneNodeSchema>
export type SceneLeaf = z.infer<typeof leaf>
export type Scene = {
  kind: 'scene3d'
  version: 1
  unit: 'm'
  angle: 'rad'
  parts: readonly (SceneLeaf | Scene)[]
}
export type ScenePart = Part<SceneLeaf | Scene>
const root = z.strictObject({
  kind: z.literal('scene3d'),
  version: z.literal(1),
  unit: z.literal('m'),
  angle: z.literal('rad'),
  parts: z.array(z.lazy((): z.ZodType<SceneLeaf | Scene> => item)).max(16384),
})
const item: z.ZodType<SceneLeaf | Scene> = z.discriminatedUnion('kind', [...leaf.options, root])
export const sceneSchema: z.ZodType<Scene> = root
/** Compose nodes, resources and other scenes into one scene declaration for compileScene. */
export function scene(...parts: ScenePart[]): Scene {
  const value = { kind: 'scene3d', version: 1, unit: 'm', angle: 'rad', parts: compose(...parts) }
  checkTree(value)
  return sceneSchema.parse(value)
}
export const sceneResult = (...parts: ResultPart<SceneLeaf | Scene>[]) =>
  withParts<SceneLeaf | Scene, Scene>(parts, (items) => scene(items))
type Options<K extends SceneLeaf['kind'], P extends string = never> = Omit<
  Extract<SceneLeaf, { kind: K }>,
  'id' | 'kind' | P
>
/** Fill the scene behind everything with one color, such as '#10141c'. */
export const background = (color: string) => ({ kind: 'background', color }) as const
/** Register a model under an id that meshes and instances refer to. Without a model, the
 * renderer must supply its triangles. */
export const geometry = (id: string, model?: Model, options: Options<'geometry', 'model'> = {}) =>
  ({ ...options, kind: 'geometry', id, ...(model && { model }) }) as const
/** Register a texture id and how it is filtered. The renderer supplies the pixels. */
export const texture = (
  id: string,
  filter: 'nearest' | 'linear' = 'linear',
  magFilter = filter,
  colorSpace?: 'linear' | 'srgb',
) => ({ kind: 'texture', id, filter, magFilter, ...(colorSpace && { colorSpace }) }) as const
/** Register a material under an id that meshes and instances refer to. */
export const material = (id: string, options: Options<'material'>) =>
  ({ ...options, kind: 'material', id }) as const
/** Register a physically based material, with color, roughness, metalness and maps. */
export const pbr = (id: string, options: Options<'material', 'shading'> = {}) =>
  material(id, { ...options, shading: 'pbr' })
/** A node without a shape. Nodes that name it as `parent` move with it. */
export const group = (id: string, options: Options<'group'> = {}) =>
  ({ ...options, kind: 'group', id }) as const
/** Place one geometry with one material, at a position, rotation in radians and scale. */
export const mesh = (
  id: string,
  geometry: string,
  material: string,
  options: Options<'mesh', 'geometry' | 'material'> = {},
) => ({ ...options, kind: 'mesh', id, geometry, material }) as const
/** Reserve room for many copies of one geometry, filled each frame through
 * `state.batch(id)`. Declare `colors: true` to color each copy. */
export const instances = (
  id: string,
  geometry: string,
  material: string,
  capacity: number,
  options: Options<'instances', 'geometry' | 'material' | 'capacity'> = {},
) => ({ ...options, kind: 'instances', id, geometry, material, capacity }) as const
/** A light with parallel rays, such as the sun, shining from its position. It casts shadows
 * when `shadow` is given. */
export const directional = (id: string, options: Options<'directional'>) =>
  ({ ...options, kind: 'directional', id }) as const
/** Soft light from every direction, blended between a sky and a ground color. */
export const hemisphere = (id: string, options: Options<'hemisphere'>) =>
  ({ ...options, kind: 'hemisphere', id }) as const
/** A view of the scene, looking along its own -Z axis. `near` and `far` are required. */
export const camera = (id: string, projection: Projection, options: ClipRange & Options<'group'>) =>
  ({ ...options, kind: 'camera', id, projection }) as const
type Channel = z.infer<typeof bindingSchema>['channel']
type UnitOf<K> = K extends 'visible'
  ? 'normalized'
  : K extends 'rx' | 'ry' | 'rz'
    ? 'rad'
    : K extends 'sx' | 'sy' | 'sz'
      ? 'ratio'
      : 'm'
/** Bind one channel of a node, such as x or visible, to a game signal. */
export const drive = <K extends Channel>(
  node: string,
  channel: K,
  signal: Signal<UnitOf<NoInfer<K>>, Clock>,
) => ({ kind: 'drive', node, channel, signal }) as const
