import { changedInstances, sameCut } from './changes'
import type { Id } from '../ir/types'
import { textureMips } from './images'
import { instanceFlag, lightKind, sceneBuffers, surfaceFlag, type SceneBufferName } from './layout'
import {
  dot,
  normalize,
  packDirection,
  packTangent,
  rotate,
  scaleVector,
  splitPosition,
  subtract,
} from './math'
import { deriveTangents } from './meshes'
import { createRanges, createTable, powerOfTwo, type Row, type Table } from './table'
import type { Instance, Light, Mesh, RenderWorld, Surface, TextureData, Vec3 } from './types'
import { cellSize } from '../shader/view'
import { fault } from '../ir/fault'

/** Where the packed scene goes. `generation` changes when a resource lost its contents and is
 * null when no plan uses it. A write with `later` may wait for frames with upload budget. */
export type SceneSink = Readonly<{
  generation(id: Id): number | null
  writeBuffer(id: Id, offset: number, data: ArrayBufferView, later?: () => void): void
  writeTexture(
    id: Id,
    region: Readonly<{
      x: number
      y: number
      layer: number
      mip: number
      width: number
      height: number
    }>,
    data: ArrayBufferView,
    later?: () => void,
  ): void
}>
export type TextureArrayName = 'scene.colorTextures' | 'scene.dataTextures'
export type ScenePack = Readonly<{
  /** Takes in the world for a frame of a view. Calling it again for the same frame does nothing. */
  sync(world: RenderWorld, view: object, frame: number): void
  /** Uploads what differs from the GPU. */
  flush(sink: SceneSink): void
  capacity(name: SceneBufferName): number
  count(name: SceneBufferName): number
  textureSize(
    id: TextureArrayName,
    limit: Limits,
  ): Readonly<{ width: number; height: number; depth: number }>
  /** Draw records of one material program. */
  /** Changes when a pair in `scene.impostors`, its mesh or its surface did. */
  impostorRevision(): number
  records(program: string): Readonly<{ first: number; count: number }>
  slotOf(instance: string): number | undefined
  /** Return the first vertex index of a mesh already present in the packed scene. */
  vertexBase(mesh: string): number
  /** Where shadow casters appeared, left, moved or changed shape since the previous frame of a
   * view: x, y, z and radius of a sphere in the world, m, and 1 when it concerns casters without
   * the flag `dynamic`. An infinite radius means that anything may have changed. */
  casterChanges(view: object): readonly number[]
  /** Casters that carry the flag `dynamic`. */
  dynamicCasters(): number
  table(name: Exclude<SceneBufferName, 'vertices' | 'indices'>): Table
}>
type Limits = Readonly<{ size: number; layers: number }>
/** Centre in the world, radius, and 1 for a caster that is not dynamic. */
type Sphere = readonly [number, number, number, number, number]
/** Changes of casters to remember for views that are not drawn in every frame. */
const logSize = 4096
/** Revisions of the world after which an instance that stands still counts as static again. */
const settleAfter = 60

/** How far some data got on its way to the GPU. */
type Stage = 'here' | 'sent' | 'none'
type Variant = { row: number; indexBase: number; stage: Stage }
type Entry = {
  mesh: Mesh
  center: Vec3
  extent: Vec3
  radius: number
  vertexBase: number
  vertexCount: number
  lists: readonly Readonly<{ indices: Uint32Array; error: number }>[]
  indexCount: number
  /** As modelled, and mirrored with reversed triangles. */
  variants: [Variant, Variant | null]
  stage: Stage
  /** Replaces a mesh that is on screen, so it must not wait for upload budget. */
  urgent: boolean
}
type Layer = { texture: TextureData; layer: number; stage: Stage; urgent: boolean }
type TextureArray = {
  layers: Map<string, Layer>
  free: number[]
  next: number
  width: number
  height: number
  generation: number | null
}

// World entries are immutable. A speculative input check builds a temporary
// pack; it can reuse geometry bounds, never another pack's slots or GPU state.
const bounds = new WeakMap<Mesh, Pick<Entry, 'center' | 'extent' | 'radius'>>()
function boundsOf(mesh: Mesh) {
  const known = bounds.get(mesh)
  if (known) return known
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  const p = mesh.positions
  for (let i = 0; i < p.length; i++) {
    low[i % 3] = Math.min(low[i % 3], p[i])
    high[i % 3] = Math.max(high[i % 3], p[i])
  }
  const center = low.map((v, i) => (v + high[i]) / 2) as unknown as Vec3
  let radius = 0
  for (let i = 0; i < p.length; i += 3)
    radius = Math.max(radius, Math.hypot(p[i] - center[0], p[i + 1] - center[1], p[i + 2] - center[2]))
  const box = { center, extent: low.map((v, i) => (high[i] - v) / 2) as unknown as Vec3, radius }
  bounds.set(mesh, box)
  return box
}

/** Creates the CPU side of the GPU scene for one world. It keeps slots stable, so that an
 * instance keeps its number for as long as it exists. */
export function createScenePack(): ScenePack {
  const tables = {
    meshes: createTable(sceneBuffers.meshes),
    instances: createTable(sceneBuffers.instances),
    surfaces: createTable(sceneBuffers.surfaces),
    lights: createTable(sceneBuffers.lights),
    batches: createTable(sceneBuffers.batches),
    members: createTable(sceneBuffers.members),
    impostors: createTable(sceneBuffers.impostors),
    draws: createTable(sceneBuffers.draws),
    casterDraws: createTable(sceneBuffers.casterDraws),
  }
  const vertices = createRanges()
  const indices = createRanges()
  const rows = createRanges()
  const entries = new Map<string, Entry>()
  const instances = createSlots<Instance>()
  const surfaces = createSlots<Surface>()
  const arrays: Record<TextureArrayName, TextureArray> = {
    'scene.colorTextures': emptyArray(),
    'scene.dataTextures': emptyArray(),
  }
  const generations = new Map<string, number>()
  const ranges = new Map<string, { first: number; count: number }>()
  let moving = new Set<number>()
  let applied: RenderWorld | undefined
  let revision: number | null = null
  let lights: readonly Light[] | null = null
  /** Counts applied revisions, to tell whether a view has already shown the current one. */
  let epoch = 0
  const seen = new WeakMap<object, { frame: number; epoch: number; since: number; changes: number }>()
  /** Changes of casters. `logged` counts all there ever were, so a view knows what it missed. */
  let log: Sphere[] = []
  let logged = 0
  const report = (...spheres: readonly Sphere[]) => {
    log.push(...spheres)
    logged += spheres.length
    if (log.length > 2 * logSize) log = log.slice(-logSize)
  }
  /** Epoch of the last movement of every dynamic instance. */
  const movedAt = new Map<number, number>()
  const sphereOf = (slot: number): Sphere | null => {
    const table = tables.instances
    const [flags] = table.read(slot, 'flags')
    if (!(flags & instanceFlag.castShadow) || !(flags & instanceFlag.resident)) return null
    const [cell, center] = [table.read(slot, 'cell'), table.read(slot, 'center')]
    return [
      cell[0] * cellSize + center[0],
      cell[1] * cellSize + center[1],
      cell[2] * cellSize + center[2],
      table.read(slot, 'radius')[0],
      flags & instanceFlag.dynamic ? 0 : 1,
    ]
  }
  const reportSlot = (slot: number) => {
    const sphere = sphereOf(slot)
    if (sphere) report(sphere)
  }
  /** Instances to report once it is known where they are and whether their mesh is there. */
  const touched = new Set<number>()
  /** Surfaces whose cutout may look different now. */
  const recut = new Set<number>()
  /** Set when an upload finished, so that what waited for it can be shown. */
  let arrived = false
  /** Set when batches may differ. Movement alone leaves them as they are. */
  let regroup = true
  /** Counts changes of what impostors show, and remembers which mesh, surface and program each has. */
  let pictureRevision = 0
  let pictureKey = ''
  const pictured = new Set<number>()

  const addMesh = (mesh: Mesh, urgent: boolean): Entry => {
    const lists = [{ indices: mesh.indices, error: 0 }, ...(mesh.levels ?? [])]
    const vertexCount = mesh.positions.length / 3
    const entry: Entry = {
      mesh,
      ...boundsOf(mesh),
      vertexBase: vertices.allocate(vertexCount),
      vertexCount,
      lists,
      indexCount: lists.reduce((sum, list) => sum + list.indices.length, 0),
      variants: [null as unknown as Variant, null],
      stage: 'none',
      urgent,
    }
    entry.variants[0] = addVariant(entry)
    return entry
  }
  const addVariant = (entry: Entry): Variant => {
    const variant: Variant = {
      row: rows.allocate(entry.lists.length),
      indexBase: indices.allocate(entry.indexCount),
      stage: 'none',
    }
    let firstIndex = variant.indexBase
    entry.lists.forEach((list, level) => {
      tables.meshes.put(variant.row + level, {
        center: entry.center,
        radius: entry.radius,
        extent: entry.extent,
        error: list.error,
        firstIndex,
        indexCount: list.indices.length,
        level,
        levels: entry.lists.length,
      })
      firstIndex += list.indices.length
    })
    return variant
  }
  const removeMesh = (entry: Entry) => {
    vertices.release(entry.vertexBase, entry.vertexCount)
    for (const variant of entry.variants) {
      if (!variant) continue
      indices.release(variant.indexBase, entry.indexCount)
      rows.release(variant.row, entry.lists.length)
      for (let level = 0; level < entry.lists.length; level++) tables.meshes.clear(variant.row + level)
    }
  }
  const resident = (entry: Entry, mirrored: boolean) =>
    // Before the first upload everything is written at once in the frame that shows it.
    generations.get('scene.vertices') === undefined ||
    entry.urgent ||
    (entry.stage === 'here' && entry.variants[mirrored ? 1 : 0]?.stage === 'here')

  const syncMeshes = (world: RenderWorld) => {
    const next = new Set(world.meshes.map((mesh) => mesh.id))
    const changed = new Set<string>()
    for (const [id, entry] of entries)
      if (!next.has(id)) {
        removeMesh(entry)
        entries.delete(id)
        changed.add(id)
      }
    for (const mesh of world.meshes) {
      const entry = entries.get(mesh.id)
      if (entry?.mesh === mesh) continue
      if (entry) removeMesh(entry)
      entries.set(mesh.id, addMesh(mesh, entry !== undefined || mesh.upload === 'immediate'))
      changed.add(mesh.id)
    }
    return changed
  }

  const syncTextures = (world: RenderWorld) => {
    for (const [id, encoding] of [
      ['scene.colorTextures', 'color'],
      ['scene.dataTextures', 'data'],
    ] as const) {
      const array = arrays[id]
      const list = world.textures.filter((texture) => texture.encoding === encoding)
      const next = new Map(list.map((texture) => [texture.id, texture]))
      for (const [key, layer] of array.layers)
        if (!next.has(key)) {
          array.layers.delete(key)
          array.free.push(layer.layer)
        }
      for (const texture of list) {
        const old = array.layers.get(texture.id)
        if (old?.texture === texture) continue
        const layer = old?.layer ?? array.free.pop() ?? array.next++
        array.layers.set(texture.id, { texture, layer, stage: 'none', urgent: old !== undefined })
      }
      array.width = powerOfTwo(Math.max(1, ...list.map((texture) => texture.width)))
      array.height = powerOfTwo(Math.max(1, ...list.map((texture) => texture.height)))
    }
  }

  const programs: string[] = []
  const packSurface = (slot: number, surface: Surface) => {
    if (programs[slot] !== surface.program) regroup = true
    programs[slot] = surface.program
    const layer = (use: keyof NonNullable<Surface['textures']>) => {
      const id = surface.textures?.[use]
      if (id === undefined) return -1
      const array =
        arrays[use === 'baseColor' || use === 'emissive' ? 'scene.colorTextures' : 'scene.dataTextures']
      const found = array.layers.get(id)
      return found && (array.generation === null || found.urgent || found.stage === 'here')
        ? found.layer
        : -1
    }
    const extra = Array.from({ length: 8 }, (_, i) => surface.extra?.[i] ?? 0)
    const extras = tables.surfaces.put(slot, { extra0: extra.slice(0, 4), extra1: extra.slice(4) })
    const changed = tables.surfaces.put(slot, {
      baseColor: surface.baseColor ?? [1, 1, 1, 1],
      emissive: surface.emissive ?? [0, 0, 0],
      metallic: surface.metallic ?? 1,
      roughness: surface.roughness ?? 1,
      normalScale: surface.normalScale ?? 1,
      occlusion: surface.occlusion ?? 1,
      alphaCutoff: surface.alphaCutoff ?? 0,
      textures: [layer('baseColor'), layer('normal'), layer('metallicRoughness'), layer('occlusion')],
      moreTextures: [layer('emissive'), layer('height')],
      flags: surface.alphaCutoff === undefined ? 0 : surfaceFlag.alphaTest,
    })
    if (extras || (changed && surface.alphaCutoff !== undefined)) recut.add(slot)
    if ((extras || changed) && pictured.has(slot)) pictureRevision++
  }

  let rasterCandidates: ReadonlySet<string> | undefined
  const packInstance = (slot: number, instance: Instance, fresh: boolean, reshaped: boolean) => {
    const before = fresh ? null : sphereOf(slot)
    const { cell, local } = splitPosition(instance.position)
    const scale: Vec3 =
      typeof instance.scale === 'object'
        ? instance.scale
        : [instance.scale ?? 1, instance.scale ?? 1, instance.scale ?? 1]
    const rotation = instance.rotation ?? ([0, 0, 0, 1] as const)
    const columns = (
      [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ] as const
    ).map((axis, i) => scaleVector(rotate(rotation, axis), scale[i]))
    const row = (r: number): Vec3 => [columns[0][r], columns[1][r], columns[2][r]]
    const [x, y, z] = [row(0), row(1), row(2)]
    const mirrored = scale[0] * scale[1] * scale[2] < 0
    const entry = entries.get(instance.mesh)!
    if (mirrored) entry.variants[1] ??= addVariant(entry)
    const variant = entry.variants[mirrored ? 1 : 0]!
    // Splitting a shared prototype replaces geometry for an already visible slot.
    // Group before submission and upload that replacement in the same frame.
    // A queued transfer still belongs to its original completion callback.
    if (
      !fresh &&
      tables.instances.read(slot, 'flags')[0] & instanceFlag.resident &&
      entry.stage !== 'sent' &&
      variant.stage !== 'sent' &&
      (entry.stage === 'none' || variant.stage === 'none')
    )
      entry.urgent = true
    const largest = Math.max(...scale.map(Math.abs))
    const reach = (r: Vec3) =>
      Math.abs(r[0]) * entry.extent[0] +
      Math.abs(r[1]) * entry.extent[1] +
      Math.abs(r[2]) * entry.extent[2]
    const table = tables.instances
    const previous: Row = {
      previousCell: table.read(slot, 'cell'),
      previousPosition: table.read(slot, 'position'),
      previousRowX: table.read(slot, 'rowX'),
      previousRowY: table.read(slot, 'rowY'),
      previousRowZ: table.read(slot, 'rowZ'),
    }
    const moved = table.put(slot, { cell, position: local, rowX: x, rowY: y, rowZ: z }) && !fresh
    const flags =
      instanceFlag.alive |
      (rasterCandidates?.has(instance.id) ? instanceFlag.virtualRaster : 0) |
      (instance.castShadow === false ? 0 : instanceFlag.castShadow) |
      (mirrored ? instanceFlag.mirrored : 0) |
      (table.read(slot, 'flags')[0] &
        (instanceFlag.resident | instanceFlag.moving | instanceFlag.dynamic))
    const surface = surfaces.slotOf(instance.surface)!
    const other = table.put(slot, { mesh: variant.row, surface, flags })
    if (other) regroup = true
    table.put(slot, {
      random: randomOf(instance.id),
      center: [0, 1, 2].map((i) => local[i] + dot([x, y, z][i], entry.center)),
      // Rounded up, because the stored transform is rounded to 32 bits.
      radius: entry.radius * largest * (1 + 1e-5) + 1e-4,
      extent: [reach(x), reach(y), reach(z)],
      scale: largest,
    })
    if (moved || other || reshaped) {
      if (before) report(before)
      touched.add(slot)
    }
    if (moved) {
      table.put(slot, { ...previous, flags: flags | instanceFlag.moving | instanceFlag.dynamic })
      moving.add(slot)
      movedAt.set(slot, epoch)
    } else settle(slot)
  }
  const settle = (slot: number) => {
    const table = tables.instances
    table.put(slot, {
      previousCell: table.read(slot, 'cell'),
      previousPosition: table.read(slot, 'position'),
      previousRowX: table.read(slot, 'rowX'),
      previousRowY: table.read(slot, 'rowY'),
      previousRowZ: table.read(slot, 'rowZ'),
      flags: table.read(slot, 'flags')[0] & ~instanceFlag.moving,
    })
  }

  const packLights = (world: RenderWorld) => {
    if (lights === world.lights) return
    lights = world.lights
    const sun = sunOf(world)
    const list = world.lights.filter((light) => light !== sun)
    list.forEach((light, i) => {
      const { cell, local } = splitPosition(light.kind === 'directional' ? [0, 0, 0] : light.position)
      const spot = light.kind === 'spot'
      tables.lights.put(i, {
        cell,
        category: lightKind[light.kind],
        position: local,
        range: light.kind === 'directional' ? (light.angularRadius ?? 0) : light.range,
        color: scaleVector(
          light.color,
          light.kind === 'directional' ? light.illuminance : light.candela,
        ),
        direction: light.kind === 'point' ? [0, -1, 0] : normalize(light.direction),
        cosInner: spot ? Math.cos(light.inner) : 1,
        cosOuter: spot ? Math.cos(light.outer) : -1,
        ...lightSize(light),
      })
    })
    tables.lights.resize(list.length)
  }

  /** Groups instances that one draw can cover. The order depends on ids and slots only, so
   * that equal worlds make equal buffers. */
  const group = () => {
    type Group = { program: string; row: number; casters: number[]; others: number[] }
    const groups = new Map<string, Group>()
    instances.each((instance, slot) => {
      const surface = surfaces.get(surfaces.slotOf(instance.surface)!)!
      const [flags] = tables.instances.read(slot, 'flags')
      const mirrored = (flags & instanceFlag.mirrored) !== 0
      const ready = resident(entries.get(instance.mesh)!, mirrored)
      if (ready !== ((flags & instanceFlag.resident) !== 0)) {
        reportSlot(slot)
        touched.add(slot)
      }
      tables.instances.put(slot, {
        flags: ready ? flags | instanceFlag.resident : flags & ~instanceFlag.resident,
      })
      if (!ready) return
      const [row] = tables.instances.read(slot, 'mesh')
      const key = `${surface.program}\n${row}`
      let found = groups.get(key)
      if (!found) groups.set(key, (found = { program: surface.program, row, casters: [], others: [] }))
      ;(flags & instanceFlag.castShadow ? found.casters : found.others).push(slot)
    })
    ranges.clear()
    let batch = 0
    let member = 0
    let impostor = 0
    let key = ''
    pictured.clear()
    const order = [...groups.values()].sort((a, b) =>
      a.program === b.program ? a.row - b.row : a.program < b.program ? -1 : 1,
    )
    for (const { program, row, casters, others } of order) {
      const list = [...casters, ...others]
      const [levels] = tables.meshes.read(row, 'levels')
      const range = ranges.get(program) ?? { first: batch, count: 0 }
      range.count += levels
      ranges.set(program, range)
      const pictures = new Map<number, number>()
      const first = impostor
      for (const slot of list) {
        const { mesh, surface: name } = instances.get(slot)!
        const [surface] = tables.instances.read(slot, 'surface')
        // The pass that adds light draws meshes only, so what glows keeps its mesh.
        const glows = surfaces.get(surfaces.slotOf(name)!)?.emissive?.some((value) => value > 0) ?? false
        const wanted = entries.get(mesh)!.mesh.impostor === true && !glows
        if (wanted && !pictures.has(surface)) {
          const [center, [radius]] = [
            tables.meshes.read(row, 'center'),
            tables.meshes.read(row, 'radius'),
          ]
          tables.impostors.put(impostor, { batch, surface, first, center, radius })
          pictures.set(surface, ++impostor)
          pictured.add(surface)
          key += `${row},${surface},${program}\n`
        }
        tables.instances.put(slot, { batch, impostor: pictures.get(surface) ?? 0 })
      }
      for (let level = 0; level < levels; level++, batch++) {
        const [indexCount] = tables.meshes.read(row + level, 'indexCount')
        const [firstIndex] = tables.meshes.read(row + level, 'firstIndex')
        tables.batches.put(batch, {
          mesh: row + level,
          level,
          first: member,
          count: list.length,
          casters: casters.length,
        })
        const record = { indexCount, firstIndex, baseVertex: 0, firstInstance: 0 }
        tables.draws.put(batch, { ...record, instanceCount: level ? 0 : list.length })
        tables.casterDraws.put(batch, { ...record, instanceCount: level ? 0 : casters.length })
        for (const slot of list) tables.members.put(member++, { instance: slot, batch })
      }
    }
    for (const name of ['batches', 'draws', 'casterDraws'] as const) tables[name].resize(batch)
    tables.members.resize(member)
    tables.impostors.resize(impostor)
    if (key !== pictureKey) pictureRevision++
    pictureKey = key
  }

  const apply = (world: RenderWorld) => {
    const changedMeshes = syncMeshes(world)
    const priorCandidates = rasterCandidates
    rasterCandidates = world.virtualGeometry?.rasterCandidates
    if (changedMeshes.size) regroup = true
    if (world.meshes.some((mesh) => mesh.impostor && changedMeshes.has(mesh.id))) pictureRevision++
    const clear = (slot: number) => {
      reportSlot(slot)
      movedAt.delete(slot)
      tables.instances.clear(slot)
      regroup = true
    }
    syncTextures(world)
    surfaces.sync(world.surfaces, (slot, surface) => packSurface(slot, surface), tables.surfaces.clear)
    const before = moving
    moving = new Set()
    const edits =
      !changedMeshes.size && priorCandidates === rasterCandidates && applied?.surfaces === world.surfaces
        ? changedInstances(applied.instances, world.instances)
        : undefined
    if (edits) {
      for (const i of edits) {
        const item = world.instances[i]
        const slot = instances.replace(item)
        packInstance(slot, item, false, false)
      }
    } else
      instances.sync(
        world.instances,
        (slot, instance, fresh) => packInstance(slot, instance, fresh, changedMeshes.has(instance.mesh)),
        clear,
        (instance) =>
          changedMeshes.has(instance.mesh) ||
          priorCandidates?.has(instance.id) !== rasterCandidates?.has(instance.id),
      )
    for (const slot of before) if (!moving.has(slot) && instances.get(slot)) settle(slot)
    for (const [slot, at] of movedAt)
      if (epoch - at > settleAfter) {
        movedAt.delete(slot)
        const [flags] = tables.instances.read(slot, 'flags')
        tables.instances.put(slot, { flags: flags & ~instanceFlag.dynamic })
        touched.add(slot)
      }
    // A surface that kept its place may have got other textures or another program.
    surfaces.each((surface, slot) => packSurface(slot, surface))
    packLights(world)
  }

  const writeMeshes = (sink: SceneSink) => {
    const vertexData = sink.generation('scene.vertices') !== null
    const indexData = sink.generation('scene.indices') !== null
    if (!vertexData && !indexData) return
    const loaded = generations.has('scene.vertices')
    const first = fresh(sink, 'scene.vertices')
    const again = fresh(sink, 'scene.indices') || first
    /** Marks data as sent and returns what to do when a deferred write was made. The first load
     * and replacements are not deferred. */
    const send = (item: { stage: Stage }, urgent: boolean) => {
      // Reallocation can complete a new mesh immediately, without a later callback.
      if (loaded && again && !urgent && item.stage !== 'here') regroup = true
      item.stage = again || urgent ? 'here' : 'sent'
      if (item.stage === 'here') return undefined
      return () => {
        item.stage = 'here'
        arrived = true
      }
    }
    for (const entry of entries.values()) {
      if (first) entry.stage = 'none'
      if (entry.stage === 'none') {
        const later = send(entry, entry.urgent)
        if (vertexData)
          sink.writeBuffer(
            'scene.vertices',
            entry.vertexBase * vertexBytes,
            packVertices(entry.mesh),
            later,
          )
      }
      entry.variants.forEach((variant, mirrored) => {
        if (!variant || (variant.stage !== 'none' && !again)) return
        const later = send(variant, entry.urgent)
        if (indexData)
          sink.writeBuffer(
            'scene.indices',
            variant.indexBase * 4,
            packIndices(entry, mirrored === 1),
            later,
          )
      })
    }
  }
  const writeTextures = (sink: SceneSink) => {
    for (const id of Object.keys(arrays) as TextureArrayName[]) {
      const array = arrays[id]
      const generation = sink.generation(id)
      if (generation === null) continue
      const again = generation !== array.generation
      array.generation = generation
      const { width, height } = sizeOf(array)
      for (const layer of array.layers.values()) {
        if (layer.stage !== 'none' && !again) continue
        const now = again || layer.urgent
        // Surfaces that showed a placeholder for this layer have to be packed again.
        if (now && layer.stage !== 'here') arrived = true
        layer.stage = now ? 'here' : 'sent'
        const mips = textureMips(layer.texture, width, height)
        mips.forEach((mip, level) => {
          const arrive = () => {
            if (level < mips.length - 1) return
            layer.stage = 'here'
            arrived = true
          }
          sink.writeTexture(
            id,
            { x: 0, y: 0, layer: layer.layer, mip: level, width: mip.width, height: mip.height },
            mip.pixels,
            now ? undefined : arrive,
          )
        })
      }
    }
  }
  const fresh = (sink: SceneSink, id: Id) => {
    const generation = sink.generation(id)
    if (generation === null || generation === generations.get(id)) return false
    generations.set(id, generation)
    return true
  }
  const sizes = new Map<TextureArray, { width: number; height: number }>()
  const sizeOf = (array: TextureArray) =>
    sizes.get(array) ?? { width: array.width, height: array.height }

  return {
    sync(world, view, frame) {
      const last = seen.get(view)
      const current = world.revision === revision && sameCut(applied, world)
      if (last?.frame === frame && current) return
      if (!current) {
        revision = world.revision
        epoch++
        apply(world)
        applied = world
      } else if (last?.epoch === epoch && moving.size) {
        // This view has already shown the last movement, and nothing moved since.
        for (const slot of moving) if (instances.get(slot)) settle(slot)
        moving = new Set()
      }
      if (arrived) {
        arrived = false
        regroup = true
        if (pictured.size) pictureRevision++
        surfaces.each((surface, slot) => packSurface(slot, surface))
      }
      if (regroup) group()
      regroup = false
      if (recut.size)
        instances.each((_, slot) => {
          if (recut.has(tables.instances.read(slot, 'surface')[0])) touched.add(slot)
        })
      recut.clear()
      for (const slot of touched) if (instances.get(slot)) reportSlot(slot)
      touched.clear()
      seen.set(view, { frame, epoch, since: last?.changes ?? -1, changes: logged })
    },
    flush(sink) {
      writeMeshes(sink)
      writeTextures(sink)
      for (const [name, table] of Object.entries(tables)) {
        const { id } = sceneBuffers[name as SceneBufferName]
        if (sink.generation(id) === null) continue
        if (fresh(sink, id)) table.markAll()
        table.flush((offset, data) => sink.writeBuffer(id, offset, data))
      }
    },
    capacity(name) {
      if (name === 'vertices') return vertices.capacity()
      if (name === 'indices') return indices.capacity()
      return tables[name].capacity()
    },
    count(name) {
      if (name === 'vertices') return vertices.used()
      if (name === 'indices') return indices.used()
      return tables[name].count()
    },
    textureSize(id, limit) {
      const array = arrays[id]
      const size = {
        width: Math.min(array.width, limit.size),
        height: Math.min(array.height, limit.size),
      }
      sizes.set(array, size)
      if (array.next > limit.layers)
        throw fault('textureLayers', ['textures'], 'The world has more textures than one array holds.', {
          resource: id,
          layers: array.next,
          limit: limit.layers,
        })
      return { ...size, depth: Math.min(powerOfTwo(array.next), limit.layers) }
    },
    impostorRevision: () => pictureRevision,
    records: (program) => ranges.get(program) ?? { first: 0, count: 0 },
    slotOf: (id) => instances.slotOf(id),
    vertexBase: (mesh) => entries.get(mesh)!.vertexBase,
    casterChanges(view) {
      const { since, changes } = seen.get(view) ?? { since: -1, changes: 0 }
      const first = since - (logged - log.length)
      if (since < 0 || first < 0) return [0, 0, 0, Infinity, 1]
      return log.slice(first, first + changes - since).flat()
    },
    dynamicCasters: () =>
      [...movedAt.keys()].filter(
        (slot) => tables.instances.read(slot, 'flags')[0] & instanceFlag.castShadow,
      ).length,
    table: (name) => tables[name],
  }
}

function lightSize(light: Light): Row {
  if (light.kind !== 'rectangle')
    return {
      right: [1, 0, 0],
      radius: light.kind === 'directional' ? 0 : (light.radius ?? 0),
      halfHeight: 0,
    }
  const forward = normalize(light.direction)
  const along = scaleVector(forward, dot(light.right, forward))
  return {
    right: normalize(subtract(light.right, along)),
    radius: light.width / 2,
    halfHeight: light.height / 2,
  }
}

/** The first directional light. It drives the sky and the cascaded shadows. */
export const sunOf = (world: RenderWorld) =>
  world.lights.find((light) => light.kind === 'directional') as
    Extract<Light, { kind: 'directional' }> | undefined

const emptyArray = (): TextureArray => ({
  layers: new Map(),
  free: [],
  next: 0,
  width: 1,
  height: 1,
  generation: null,
})

/** Keeps every item in the slot it got first and reuses the slots of removed items. */
function createSlots<T extends { id: string }>() {
  const slots: (T | undefined)[] = []
  const byId = new Map<string, number>()
  const free: number[] = []
  return {
    replace(item: T) {
      const slot = byId.get(item.id)!
      slots[slot] = item
      return slot
    },
    slotOf: (id: string) => byId.get(id),
    get: (slot: number) => slots[slot],
    each(run: (item: T, slot: number) => void) {
      slots.forEach((item, slot) => item && run(item, slot))
    },
    sync(
      items: readonly T[],
      put: (slot: number, item: T, fresh: boolean) => void,
      clear: (slot: number) => void,
      stale: (item: T) => boolean = () => false,
    ) {
      const next = new Set(items.map((item) => item.id))
      for (const [id, slot] of byId)
        if (!next.has(id)) {
          byId.delete(id)
          slots[slot] = undefined
          free.push(slot)
          clear(slot)
        }
      free.sort((a, b) => b - a)
      for (const item of items) {
        let slot = byId.get(item.id)
        const fresh = slot === undefined
        if (slot === undefined) {
          slot = free.pop() ?? slots.length
          byId.set(item.id, slot)
        }
        const same = slots[slot] === item && !stale(item)
        slots[slot] = item
        if (!same) put(slot, item, fresh)
      }
    },
  }
}

const vertexBytes = 32
function packVertices(mesh: Mesh): Uint32Array {
  const count = mesh.positions.length / 3
  const u32 = new Uint32Array((count * vertexBytes) / 4)
  const f32 = new Float32Array(u32.buffer)
  const tangents = mesh.tangents ?? deriveTangents(mesh)
  const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255)
  for (let i = 0; i < count; i++) {
    const at = i * 8
    f32.set(mesh.positions.subarray(i * 3, i * 3 + 3), at)
    const c = mesh.colors
    u32[at + 3] = c
      ? (byte(c[i * 4]) |
          (byte(c[i * 4 + 1]) << 8) |
          (byte(c[i * 4 + 2]) << 16) |
          (byte(c[i * 4 + 3]) << 24)) >>>
        0
      : 0xffffffff
    u32[at + 4] = packDirection(slice(mesh.normals, i * 3))
    u32[at + 5] = packTangent(slice(tangents, i * 4), tangents[i * 4 + 3])
    f32[at + 6] = mesh.uvs?.[i * 2] ?? 0
    f32[at + 7] = mesh.uvs?.[i * 2 + 1] ?? 0
  }
  return u32
}
const slice = (data: Float32Array, at: number): Vec3 => [data[at], data[at + 1], data[at + 2]]
function packIndices(entry: Entry, mirrored: boolean): Uint32Array {
  const out = new Uint32Array(entry.indexCount)
  let at = 0
  for (const { indices } of entry.lists)
    for (let i = 0; i < indices.length; i += 3) {
      out[at++] = entry.vertexBase + indices[i]
      out[at++] = entry.vertexBase + indices[i + (mirrored ? 2 : 1)]
      out[at++] = entry.vertexBase + indices[i + (mirrored ? 1 : 2)]
    }
  return out
}
/** FNV-1a, spread to a number in [0, 1). */
function randomOf(id: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193)
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  return ((h ^ (h >>> 13)) >>> 8) / 2 ** 24
}
