import { define, extend, override, within } from '../../ir/compose'
import type { Document } from '../../ir/types'
import { fail } from '../../ir/fault'
import { lookAt } from '../../scene/math'
import type { Instance, RenderWorld, Surface, Vec3 } from '../../scene/types'
import { farHierarchy, type FarDirectory } from '../session/hierarchy'
import type { Draw, Eye, Lookup, Request } from '../session/types'

export type AuxiliaryKind = 'shadow' | 'probe'
export type AuxiliaryEye = Eye & { kind: AuxiliaryKind }

/** Orthographic selection envelope for the existing light-space cascades. Include
 * off-screen blockers between the receiver sphere and the sun. */
export function casterEye(
  id: string,
  center: Vec3,
  radius: number,
  toSun: Vec3,
  reach: number,
  size: number,
): AuxiliaryEye {
  const length = Math.hypot(...toSun)
  if (!(length > 0 && radius > 0 && reach >= 0 && Number.isSafeInteger(size) && size > 0))
    fail('farCaster', [id], 'Invalid receiver or light extent.')
  const d = (radius + reach + 1) / length
  const position: Vec3 = [center[0] + d * toSun[0], center[1] + d * toSun[1], center[2] + d * toSun[2]]
  const rotation = lookAt(position, center, Math.abs(toSun[1] / length) > 0.99 ? [1, 0, 0] : [0, 1, 0])
  return {
    id,
    kind: 'shadow',
    size: [size, size],
    camera: {
      position,
      rotation,
      projection: 'orthographic',
      near: 1,
      far: 2 * radius + reach + 1,
      height: 2 * radius,
    },
    previous: null,
    cut: true,
  }
}

/** A cube encloses every capture direction. The orthographic selector is used only
 * for the envelope; perspective error is checked independently for all six faces. */
export function probeEye(id: string, center: Vec3, reach: number, face: number): AuxiliaryEye {
  if (!(reach > 0 && Number.isSafeInteger(face) && face > 0))
    fail('farProbe', [id], 'Invalid probe reach or face size.')
  return {
    id,
    kind: 'probe',
    size: [face, face],
    camera: {
      projection: 'orthographic',
      position: [center[0], center[1], center[2] + reach + 1],
      rotation: [0, 0, 0, 1],
      near: 1,
      far: 2 * reach + 1,
      height: 2 * reach,
    },
    previous: null,
    cut: true,
  }
}

const role = (feature: string) =>
  feature === 'lighting.probes'
    ? 'probe'
    : feature === 'shadow.cascaded' || feature === 'shadow.local'
      ? 'shadow'
      : undefined
const alias = (kind: AuxiliaryKind, value: string) => 'aux.' + kind + '.' + value
const relevant = (kind: AuxiliaryKind, set: string) =>
  kind === 'probe' ? set === 'opaque' : set === 'masked' || set === 'solid'

/** Extend only auxiliary raster material sets. Original surfaces remain eligible in
 * both main and auxiliary passes. Private variants have no membership in any main set.
 * The world owns the mesh/surface catalog; only auxiliary instance rows are added here. */
export function auxiliaryConsumers(
  base: Document,
  directories: readonly FarDirectory[],
  kinds: readonly AuxiliaryKind[],
) {
  const enabled = new Set(kinds)
  if (!enabled.size || enabled.size !== kinds.length)
    fail('farConsumer', [], 'Choose unique shadow or probe consumers.')
  const reserved = (set: string) => kinds.some((kind) => set.startsWith(alias(kind, '')))
  for (const item of base.materials)
    if (reserved(item.id) || item.sets.some(reserved))
      fail('farConsumer', [item.id], 'Reserved auxiliary material or set.')
  for (const feature of base.features)
    for (const impl of feature.implementations)
      for (const pass of impl.passes ?? []) {
        if (pass.type === 'raster' && pass.materials && reserved(pass.materials))
          fail('farConsumer', [pass.id], 'Reserved auxiliary raster set.')
      }
  const used = new Set<AuxiliaryKind>()
  const changes = base.features.flatMap((f) => {
    const kind = role(f.id)
    if (!kind || !enabled.has(kind)) return []
    const patches = f.implementations.flatMap((impl) => {
      const edits = (impl.passes ?? []).flatMap((pass) => {
        if (pass.type !== 'raster' || !pass.materials || !relevant(kind, pass.materials)) return []
        used.add(kind)
        return [override({ ...pass, materials: alias(kind, pass.materials) })]
      })
      return edits.length ? [within(impl.id, ...edits)] : []
    })
    return patches.length ? [override(extend(f, ...patches))] : []
  })
  for (const kind of enabled)
    if (!used.has(kind)) fail('farConsumer', [kind], 'No matching receiver pass in this document.')
  const available = new Set<string>()
  const originals = base.materials.map((m) => {
    const additional = kinds.flatMap((kind) =>
      m.sets.filter((set) => relevant(kind, set)).map((set) => alias(kind, set)),
    )
    return override({ ...m, sets: [...m.sets, ...additional] })
  })
  const extra = base.materials.flatMap((m) =>
    kinds.flatMap((kind) => {
      const sets = m.sets.filter((set) => relevant(kind, set)).map((set) => alias(kind, set))
      if (!sets.length) return []
      const id = alias(kind, m.id)
      available.add(id)
      return [{ ...m, id, sets }]
    }),
  )
  const document = define(base.id, base, ...changes, ...originals, ...extra)
  const hierarchy = farHierarchy(
    directories.map((d) => ({
      ...d,
      gpuFrontier: false,
      visibility(request, eye) {
        const custom = d.visibility?.(request, eye)
        return {
          ...custom,
          allowed(node, candidate) {
            if (
              !['original', 'proxy', 'trianglePage', 'ring'].includes(candidate.form) ||
              custom?.allowed?.(node, candidate) === false
            )
              return false
            if (
              eye.kind === 'probe' &&
              candidate.errorM > 0 &&
              eye.camera.projection === 'orthographic'
            ) {
              const centerZ = eye.camera.position[2] - eye.camera.height / 2 - eye.camera.near
              // Nearest face depth is at least distance/sqrt(3). Bound each component's
              // perspective drift at the worst face corner, including error in the divisor.
              const nearest =
                (Math.hypot(
                  node.center[0] - eye.camera.position[0],
                  node.center[1] - eye.camera.position[1],
                  node.center[2] - centerZ,
                ) -
                  node.radius) /
                Math.sqrt(3)
              const e = candidate.errorM
              if (nearest <= e || (Math.SQRT2 * e * eye.size[1]) / (nearest - e) > d.policy.errorPx)
                return false
            }
            return true
          },
        }
      },
    })),
  )
  const accepted = new Map<string, { seq: number; generation: number }>()
  const aliases = new WeakMap<Surface, Map<AuxiliaryKind, Surface>>()
  const rows = new WeakMap<Instance, Map<string, Instance>>()
  function prepare(
    request: Request,
    world: RenderWorld,
    lookup: Lookup,
    expand: (draw: Draw, eye: AuxiliaryEye, lookup: Lookup) => readonly Instance[],
  ) {
    if (!Number.isSafeInteger(request.seq) || request.seq < 0)
      fail('farConsumer', ['seq'], 'Require a nonnegative display sequence.')
    if (request.publication.world !== world.id)
      fail('farConsumer', [world.id], 'A consumer belongs to its source world.')
    const eyes = request.eyes.filter((e): e is AuxiliaryEye => e.kind === 'probe' || e.kind === 'shadow')
    if (
      eyes.length !== kinds.length ||
      new Set(eyes.map((e) => e.kind)).size !== eyes.length ||
      new Set(eyes.map((e) => e.id)).size !== eyes.length ||
      eyes.some((e) => !enabled.has(e.kind))
    )
      fail('farConsumer', ['eyes'], 'Use one conservative envelope per enabled consumer.')
    for (const eye of eyes)
      if (
        eye.kind === 'probe' &&
        (eye.camera.projection !== 'orthographic' ||
          eye.camera.rotation.some((x, i) => x !== (i === 3 ? 1 : 0)) ||
          eye.size[0] !== eye.size[1] ||
          Math.abs(eye.camera.far - eye.camera.near - eye.camera.height) > 1e-5)
      )
        fail('farConsumer', [eye.id], 'Use probeEye to cover all six capture directions.')
    const auxiliary = { ...request, eyes }
    const choices = hierarchy.select!(auxiliary, world, lookup)
    const surfaces = new Map(world.surfaces.map((s) => [s.id, s]))
    const meshes = new Set(world.meshes.map((m) => m.id))
    const added = new Map<string, Surface>()
    const instances: Instance[] = []
    const ids = new Set(world.instances.map((item) => item.id))
    for (const [i, choice] of choices.entries()) {
      const eye = eyes[i],
        kind = eye.kind
      for (const draw of choice.draws) {
        const materialized = expand(draw, eye, lookup)
        if (!materialized.length)
          fail('farConsumer', [eye.id, draw.node], 'Empty auxiliary replacement.')
        for (const item of materialized) {
          if (kind === 'shadow' && item.castShadow === false) continue
          const source =
            surfaces.get(item.surface) ??
            fail('farConsumer', [item.surface], 'Missing auxiliary surface.')
          if (!meshes.has(item.mesh)) fail('farConsumer', [item.mesh], 'Missing auxiliary mesh.')
          const program = alias(kind, source.program)
          if (!available.has(program))
            fail('farConsumer', [source.program], 'The material cannot participate in this consumer.')
          const surface = alias(kind, source.id)
          if (surfaces.has(surface))
            fail('farConsumer', [surface], 'Reserved surface name already in use.')
          const values = aliases.get(source) ?? new Map<AuxiliaryKind, Surface>()
          if (!values.has(kind)) values.set(kind, { ...source, id: surface, program })
          aliases.set(source, values)
          added.set(surface, values.get(kind)!)
          const id = alias(kind, item.id)
          if (ids.has(id)) fail('farConsumer', [id], 'Duplicate auxiliary instance.')
          ids.add(id)
          const variants = rows.get(item) ?? new Map<string, Instance>()
          if (!variants.has(id))
            variants.set(id, { ...item, id, surface, castShadow: kind === 'shadow' })
          rows.set(item, variants)
          instances.push(variants.get(id)!)
        }
      }
    }
    const published: RenderWorld = {
      ...world,
      revision: request.seq,
      instances: [...world.instances, ...instances],
      surfaces: [...world.surfaces, ...added.values()],
    }
    // Commit selection history only when the application's corresponding image was accepted.
    return {
      world: published,
      choices,
      accept(view: string) {
        if (!eyes.some((e) => e.id === view)) fail('farConsumer', [view], 'Unknown auxiliary view.')
        const previous = accepted.get(view)
        if (
          previous &&
          (request.deviceGeneration < previous.generation ||
            (request.deviceGeneration === previous.generation && request.seq <= previous.seq))
        )
          return
        hierarchy.accepted!(auxiliary, view)
        accepted.set(view, { generation: request.deviceGeneration, seq: request.seq })
      },
    }
  }
  return { document, prepare }
}
