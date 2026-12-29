import { z } from 'zod'
import {
  attempt,
  EngineFault,
  modelSurfaceAddress,
  pickModelFace,
  repickModelFace,
  resolveModelSurface,
  type ArtifactInstance,
  type ModelArtifact,
  type ModelHit,
  type Result,
} from '../../engine'
import { canonical, freeze, same } from '../../ir/data'
import { hashText } from '../../shader/hash'
import { fault } from '../../ir/fault'
import { exportModelGlb, type GlbLossKind, type ModelGlbOptions } from '../../scene/glb'
import type { GlbFinish } from '../../scene/static-pbr'
import type { Surface, TextureData } from '../../scene/types'
import { encodeMaterialPng } from './exchange-map'
import { checkSamples, type MaterialSampleSet } from './research-samples'

const name = z.string().min(1)
const seed = z.int().min(0).max(1_000_000)
const row = z.strictObject({
  instance: name,
  part: name,
  path: z.array(name).min(1),
  owner: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('source'), document: name, part: name, source: name }),
    z.strictObject({ kind: z.literal('assembly') }),
  ]),
  role: name,
  finish: name,
  coordinates: z.union([
    z.strictObject({ kind: z.literal('part'), seed }),
    z.strictObject({ kind: z.enum(['chart', 'assemblyBake']), seed, chartId: name, basisDigest: name }),
  ]),
  optics: z.union([
    z.strictObject({ kind: z.literal('opaque') }),
    z.strictObject({ kind: z.literal('sheet'), section: name, thicknessM: z.number().positive() }),
  ]),
})
export const materialBindingSchema = z.strictObject({
  version: z.literal(1),
  document: name,
  definition: name,
  sourceDigest: name,
  assemblyDigest: name,
  rows: z.array(row),
})
export type MaterialBinding = z.output<typeof row>
type Model = Parameters<typeof modelSurfaceAddress>[0]
type Ray = Parameters<typeof repickModelFace>[1]
type StaticFinish = Readonly<{ paint: Omit<Surface, 'id'>; finish: GlbFinish }>
function checked<T>(r: Result<T>) {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}

/** Join one display snapshot to the host's approved placement table, without copying geometry. */
export function materialBindings(
  artifact: ModelArtifact,
  input: unknown,
  approved: Readonly<{
    document: string
    definition: string
    sourceDigest: string
    assemblyDigest: string
    revision: number
    finishes: Readonly<Record<string, StaticFinish>>
    placement: (item: ArtifactInstance) => readonly string[]
  }>,
) {
  const table = freeze(materialBindingSchema.parse(input))
  for (const key of ['document', 'definition', 'sourceDigest', 'assemblyDigest'] as const)
    if (table[key] !== approved[key])
      throw fault('materialStale', [key], 'The binding belongs to another revision.')
  if (artifact.revision !== approved.revision)
    throw fault('materialStale', ['revision'], 'The display has changed.')
  const bindingDigest = hashText(canonical(table))
  const instances = new Map(artifact.instances.map((item) => [item.id, item]))
  const byId = new Map<string, MaterialBinding>()
  const finishes = new Map<string, StaticFinish>()
  for (const [i, binding] of table.rows.entries()) {
    const { instance, role, part, path, finish, coordinates, optics } = binding
    const item = instances.get(instance)
    if (
      !item ||
      byId.has(instance) ||
      item.part !== part ||
      item.material !== role ||
      !same(approved.placement(item), path)
    )
      throw fault(
        'materialBinding',
        ['rows', i],
        'The draw, role and placement must match exactly once.',
      )
    if (!Object.hasOwn(approved.finishes, finish))
      throw fault('materialBinding', ['rows', i, 'finish'], 'Unknown finish.', { finish })
    const style = approved.finishes[finish]
    if ((optics.kind === 'sheet') !== (style.finish.transmission !== undefined))
      throw fault('materialBinding', ['rows', i, 'optics'], 'The finish and physical section disagree.')
    if (coordinates.kind !== 'part' && !item.mesh.uvs)
      throw fault(
        'materialBinding',
        ['rows', i, 'coordinates'],
        'Chart and assembly baking need texture coordinates.',
      )
    if (!finishes.has(finish)) finishes.set(finish, freeze(structuredClone(style)))
    byId.set(instance, binding)
  }
  if (byId.size !== artifact.instances.length)
    throw fault('materialBinding', ['rows'], 'Every material region needs a binding.')
  function lookup(item: ArtifactInstance) {
    if (instances.get(item.id) !== item)
      throw fault('materialStale', ['instance'], 'Expected a draw from the approved display.')
    return byId.get(item.id)!
  }
  function style(item: ArtifactInstance) {
    return finishes.get(lookup(item).finish)!
  }
  return {
    paint: (item: ArtifactInstance) => style(item).paint,
    finish: (item: ArtifactInstance) => style(item).finish,
    placement: (item: ArtifactInstance) => lookup(item).path,
    /** Replace only the material key of a single selected placement. This cannot change source geometry. */
    reassign(
      selection: { binding: MaterialBinding; bindingDigest: string; revision: number },
      finish: string,
    ) {
      if (
        selection.revision !== artifact.revision ||
        selection.bindingDigest !== bindingDigest ||
        !same(byId.get(selection.binding.instance), selection.binding)
      )
        throw fault('materialStale', ['selection'], 'Pick the placement again on the latest display.')
      if (!Object.hasOwn(approved.finishes, finish))
        throw fault('materialBinding', ['finish'], 'Unknown finish.', { finish })
      const replacement = approved.finishes[finish]
      if (
        (selection.binding.optics.kind === 'sheet') !==
        (replacement.finish.transmission !== undefined)
      )
        throw fault('materialBinding', ['optics'], 'The replacement needs a different optical section.')
      return freeze({
        ...table,
        rows: table.rows.map((r) => (r.instance === selection.binding.instance ? { ...r, finish } : r)),
      })
    },
    /** A coarse hit, a foreign assembly or an ambiguous ray never grants a face edit. */
    select(hit: ModelHit, owner?: { model: Model; ray: Ray }) {
      return attempt(() => {
        const picked = checked(pickModelFace(artifact, hit))
        const binding = byId.get(hit.instance)!
        const part = {
          binding,
          bindingDigest,
          revision: artifact.revision,
          part: picked.part,
          sourceDigest: table.sourceDigest,
        }
        if (!owner || binding.owner.kind === 'assembly') return { ...part, address: null }
        const { model, ray } = owner
        if (
          ray.instance !== hit.instance ||
          ray.revision !== hit.revision ||
          model.plan.source.id !== binding.owner.document ||
          model.plan.contentId !== table.definition
        )
          throw fault(
            'materialOwner',
            ['owner'],
            'The owner, ray and source must refer to this display.',
          )
        const detail = checked(repickModelFace(artifact, ray))
        if (!detail.surface || detail.triangle !== hit.triangle || !same(detail.face, picked.face))
          return { ...part, address: null }
        if (detail.surface.source !== binding.owner.source)
          throw fault(
            'materialOwner',
            ['owner', 'source'],
            'Surface provenance differs from the selected chart.',
          )
        const address = checked(modelSurfaceAddress(model, { ...detail, part: binding.owner.part }))
        const match = checked(resolveModelSurface(model, address))
        if (match.faces.length !== 1 || !same(match.faces[0].key, picked.face))
          return { ...part, address: null }
        return { ...part, address }
      })
    },
  }
}

/** Pack linear base colour, tangent normals and occlusion/roughness/metalness for pbr-static@2. */
export function staticMaterialMaps(
  id: string,
  samples: MaterialSampleSet,
  occlusion?: ArrayLike<number>,
  emissive?: ArrayLike<number>,
) {
  checkSamples(samples)
  const { width, height, color, normal, roughness, metallic } = samples
  if (occlusion && occlusion.length !== width * height)
    throw fault('materialChannel', ['occlusion'], 'Incomplete channel.')
  const textures: TextureData[] = []
  function plane(slot: string, encoding: 'color' | 'data', read: (i: number, c: number) => number) {
    const pixels = new Uint8Array(width * height * 4)
    for (let i = 0; i < width * height; i++) {
      for (let c = 0; c < 3; c++) {
        const value = read(i, c)
        if (!Number.isFinite(value) || value < 0 || value > 1)
          throw fault('materialValue', [slot, i, c], 'Expected a normalized channel.')
        const encoded =
          encoding === 'color'
            ? value <= 0.0031308
              ? 12.92 * value
              : 1.055 * value ** (1 / 2.4) - 0.055
            : value
        pixels[4 * i + c] = Math.round(255 * encoded)
      }
      pixels[4 * i + 3] = 255
    }
    const texture = { id: id + '/' + slot, width, height, pixels, encoding }
    textures.push(texture)
    return texture.id
  }
  const baseColor = plane('color', 'color', (i, c) => color[3 * i + c])
  const orm = plane('orm', 'data', (i, c) =>
    c === 0 ? (occlusion?.[i] ?? 1) : c === 1 ? roughness[i] : (metallic?.[i] ?? 0),
  )
  let intensity = 1
  if (emissive) {
    if (emissive.length !== width * height * 3)
      throw fault('materialChannel', ['emissive'], 'Incomplete channel.')
    for (let i = 0; i < emissive.length; i++) intensity = Math.max(intensity, emissive[i])
  }
  const slots = {
    baseColor,
    ...(emissive && { emissive: plane('emissive', 'color', (i, c) => emissive[3 * i + c] / intensity) }),
    occlusion: orm,
    metallicRoughness: orm,
    ...(normal && { normal: plane('normal', 'data', (i, c) => normal[3 * i + c] * 0.5 + 0.5) }),
  }
  const paint: Omit<Surface, 'id'> = {
    program: 'standard',
    textures: slots,
    baseColor: [1, 1, 1, 1],
    ...(emissive && { emissive: [intensity, intensity, intensity] as const }),
  }
  return { textures, slots, paint, ...(samples.heightM && { heightM: samples.heightM }) }
}

export type MaterialLossApproval = Readonly<{
  sourceDigest: string
  outputRevision: number
  path: readonly string[]
  kind: GlbLossKind
  replacement: string
}>
/** The existing GLB writer checks kinds. This second check authorizes each exact source path. */
export function exportMaterialGlb(
  artifact: ModelArtifact,
  options: Omit<ModelGlbOptions, 'profile' | 'quality' | 'allowLoss' | 'encodePng'> & {
    sourceDigest: string
    approvals: readonly MaterialLossApproval[]
    paint: NonNullable<ModelGlbOptions['paint']>
    finish: NonNullable<ModelGlbOptions['finish']>
  },
) {
  return attempt(() => {
    const { sourceDigest, approvals, outputRevision } = options
    if (!sourceDigest) throw fault('materialStale', ['sourceDigest'], 'The source digest is required.')
    const current = approvals.filter(
      (a) => a.sourceDigest === sourceDigest && a.outputRevision === outputRevision,
    )
    const approved = new Set(current.map((a) => canonical(a)))
    const file = checked(
      exportModelGlb(artifact, {
        ...options,
        profile: 'pbr-static@2',
        quality: 'full',
        encodePng: encodeMaterialPng,
        allowLoss: current.map((a) => a.kind),
      }),
    )
    for (const { item: kind, path, replacement } of file.report.losses) {
      const request = { sourceDigest, outputRevision, path, kind, replacement }
      if (!approved.has(canonical(request)))
        throw fault(
          'glbRequired',
          [...path, kind],
          'No matching approval for this replacement.',
          request,
        )
    }
    return file
  })
}
