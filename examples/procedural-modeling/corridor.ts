import { z } from 'zod'
import {
  boxSolid,
  combineAssembly,
  jitteredGrid,
  materializeModel,
  modelSourceSchema,
  openModelSource,
  resolveModelSites,
  selectModelFaces,
  workshopV2,
  type Assembly,
  type AssemblyLeaf,
  type ModelSite,
  type ModelSource,
  type SolidPart,
  type XYZ,
} from '../../packages/engine/src/modeling/index.js'
import {
  collection,
  compile,
  execute,
  fields,
  inputs,
  list,
  lookup,
  math,
} from '../../packages/engine/src/operation/index.js'
import { EngineFault, type Result } from '../../packages/engine/src/result.js'
import { crateSource } from './crate.js'
import { revolve } from './engine-shapes.js'

function value<T>(r: Result<T>) {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}

const top = ['plate', 'face', '+Y']
const side = ['plate', 'face', '+X']
const address = (module: string, key: readonly unknown[]) => JSON.stringify([module, key])
const keys = z.array(z.string())
const input = {
  area: z.object({ minX: z.number(), maxX: z.number(), minZ: z.number(), maxZ: z.number() }),
  up: keys,
  allowed: keys,
  blocked: keys,
}
const { area, up, allowed, blocked } = inputs(input)
const inside = collection.intersection(up, allowed)
const eligible = collection.difference(inside, blocked)
const layer = {
  id: 'fasteners',
  radius: 0.1,
  height: 0.02,
  gap: 0.3,
  priority: 1,
  excluded: ['m1'],
  blocked: ['m6'],
}
const plate = { id: 'plate', width: 10, height: 4, depth: 6 }
const frame = { id: 'frame', width: 10, height: 0.52, depth: 0.16 }
const lamp = { id: 'light', width: 6, height: 0.04, depth: 0.1 }
const boxes = [plate, frame, lamp].map((options) => ({ use: 'shape.box@1', options }))

type Layout = 'whole' | 'left-first' | 'right-first'
type CorridorOptions = { seed: number; pose: 0 | 1; budget: 'high' | 'low'; layout?: Layout }
const moduleIds = Array.from({ length: 8 }, (_, i) => 'm' + i)
const turn = -Math.atan2(3, 4)
// Rotate the whole assembly about (40,0,3), then raise it half a metre.
function position([x, y, z]: XYZ, pose: 0 | 1): [number, number, number] {
  if (!pose) return [x, y, z]
  const c = Math.cos(turn),
    s = Math.sin(turn)
  return [x, 0.5 + c * y - s * (z - 3), 3 + s * y + c * (z - 3)]
}
function room({ seed, pose }: CorridorOptions) {
  const compose: unknown[] = [...boxes]
  const outputs: string[] = []
  function place(id: string, input: string, local: XYZ) {
    compose.push({
      use: 'part.place@1',
      options: { id, input, position: position(local, pose), rotation: [pose * turn, 0, 0] },
    })
    outputs.push(id)
  }
  for (const [i, id] of moduleIds.entries()) place(id, 'plate', [10 * i + 5, 0, 3])
  for (const i of moduleIds.keys()) {
    const x = 10 * i + 5
    place('rail' + i, 'frame', [x, 2.26, -0.08])
    place('edge' + i, 'frame', [x, 2.26, 6.08])
    place('lamp' + i, 'light', [x, 2.54, -0.08])
  }
  return modelSourceSchema.parse({
    kind: 'modeling.source',
    version: 1,
    id: 'corridor',
    library: workshopV2.name,
    seed,
    unit: 'm',
    angle: 'rad',
    program: { version: 1, compose },
    outputs,
  })
}

function decorate(floors: readonly SolidPart[], { seed, layout = 'whole', budget }: CorridorOptions) {
  const candidates = collection.map(jitteredGrid(area, { seed, spacing: 10 }), (s) =>
    fields({ site: s, variant: math.keyedRandom(lookup(s, 'i'), lookup(s, 'j'), seed + 100) }),
  )
  const plan = value(compile(fields({ candidates, inside, eligible }), { inputs: input }))
  const cut = JSON.stringify(['corridor', workshopV2.contentId, seed, layer])
  const variants = new Map<number, number>()
  function region(id: string, first: number, end: number) {
    const parts = floors.slice(first, end)
    const up = parts.map((p) => {
      const found = value(
        selectModelFaces(p, {
          space: 'local',
          axis: [0, 1, 0],
          minDot: 0.999999,
          expect: 'one',
          pin: top,
        }),
      )
      return address(p.id, found.faces[0].key)
    })
    const allowed = parts
      .filter((p) => !layer.excluded.includes(p.id))
      .flatMap((p) => [address(p.id, top), address(p.id, side)])
    const blocked = parts.filter((p) => layer.blocked.includes(p.id)).map((p) => address(p.id, top))
    const result = value(
      execute(plan, {
        inputs: { area: { minX: first * 10, maxX: end * 10, minZ: 0, maxZ: 10 }, up, allowed, blocked },
      }),
    )
    return {
      id,
      cut,
      candidates: result.candidates.map(({ site, variant }): ModelSite => {
        const { i, j } = site
        const module = 'm' + i
        const face = address(module, top)
        const key = ['corridor', ['bolts'], [module], top, layer.id, String(i), String(j)]
        // An excluded face has no random sample. Keep its audit row at the module centre.
        if (!result.eligible.includes(face)) {
          variants.set(i, 0.5)
          return {
            key,
            x: 10 * i + 5,
            z: 3,
            i,
            j,
            priority: layer.priority,
            excluded: result.inside.includes(face) ? 'forbidden' : 'outside',
          }
        }
        variants.set(i, variant)
        const [x, z] = i === 3 ? [39.875, 3] : i === 4 ? [40.125, 3] : [site.x, site.z * 0.6]
        return { key, x, z, i, j, priority: layer.priority }
      }),
    }
  }
  const regions =
    layout === 'whole'
      ? [region('all', 0, 8)]
      : layout === 'left-first'
        ? [region('left', 0, 4), region('right', 4, 8)]
        : [region('right', 4, 8), region('left', 0, 4)]
  const spacing = 2 * layer.radius + layer.gap
  const decisions = value(
    resolveModelSites(regions, {
      regions: layout === 'whole' ? ['all'] : ['left', 'right'],
      spacing,
      cut,
      budget: budget === 'high' ? 8 : 2,
    }),
  )
  return decisions.map(({ site, reason, blockedBy, distance }) => {
    const selected = reason === 'selected'
    const mark = selected && budget === 'low'
    const part = 'm' + site.i
    return {
      part,
      site,
      layer: layer.id,
      reason,
      blockedBy,
      distance,
      spacing,
      mark,
      representation: selected ? (mark ? 'material' : 'geometry') : 'omitted',
      variant: variants.get(site.i)!,
      u: (site.x - 10 * site.i) / 10,
      v: 1 - site.z / 6,
    }
  })
}

// A placed bounding box declares the dimensions and sites. The project style
// resolves the high budget head to the same lathe recipe used by B02.
function bolts(
  source: ModelSource,
  sites: ReturnType<typeof decorate>,
  pose: 0 | 1,
): ModelSource | undefined {
  const rows = sites
    .filter((s) => s.representation === 'geometry')
    .map(({ site }) => {
      const at = position([site.x, 2 + layer.height / 2, site.z], pose)
      return fields({
        site: list(JSON.stringify(site.key)),
        position: list(...at),
        rotation: list(pose * turn, 0, 0),
      })
    })
  if (!rows.length) return
  const operation = value(compile(list(...rows), { inputs: {} })).document
  const compose: ModelSource['program']['compose'] = [
    {
      use: 'shape.box@1',
      options: { id: 'head', width: 2 * layer.radius, height: layer.height, depth: 2 * layer.radius },
    },
    {
      use: 'part.instances@1',
      options: {
        id: 'bolts',
        input: 'head',
        operation: JSON.parse(JSON.stringify(operation)),
        bindings: {},
      },
    },
  ]
  return { ...source, program: { ...source.program, compose }, outputs: ['bolts'] }
}
function fitHeads(parts: readonly SolidPart[]) {
  const first = parts.find((p) => p.placements && p.solid.vertexKeys?.[0][0] === 'head')
  if (!first) return parts
  const [radius, h] = first.solid.vertices[7]
  const head = revolve(
    'head',
    [
      [0, -h],
      [radius, -h],
      [radius, h * 0.45],
      [radius * 0.86, h],
      [0, h],
    ],
    12,
  )
  return parts.map((part) =>
    part.solid === first.solid ? { ...part, solid: head, role: 'fastener' } : part,
  )
}

function gameplay(floors: readonly SolidPart[], pose: 0 | 1) {
  const children: AssemblyLeaf[] = floors.map((part, i) => ({
    id: part.id,
    shape: 'plate',
    color: part.color,
    position: position([10 * i + 5, 0, 3], pose),
    up: [0, Math.cos(pose * turn), Math.sin(pose * turn)],
    anchors: {
      left: { position: [-5, 0, 0], axis: [-1, 0, 0] },
      right: { position: [5, 0, 0], axis: [1, 0, 0] },
    },
  }))
  const attachments = children.slice(1).map(({ id }, i) => ({
    from: { part: [children[i].id], anchor: 'right' },
    to: { part: [id], anchor: 'left' },
  }))
  const assembly: Assembly = { id: 'corridor', children, attachments }
  return value(combineAssembly(assembly, { plate: floors[0].solid }))
}

/** Reopen a saved workshop source with this project's lathed fastener profile. */
export function corridorParts(source: unknown) {
  return fitHeads(value(openModelSource(source, workshopV2)).parts)
}

/** Generate the eight bays and all placement decisions, including the omitted sites. */
export function corridor(options: CorridorOptions) {
  const source = room(options)
  const roomParts = value(openModelSource(source, workshopV2)).parts
  const floors = roomParts.slice(0, moduleIds.length)
  const sites = decorate(floors, options)
  // The fastener operation contains its own prototype and all site transforms.
  // Evaluate only that section, then keep both declarations in the editable source.
  const heads = bolts(source, sites, options.pose)
  const parts = heads ? [...roomParts, ...corridorParts(heads)] : roomParts
  if (heads) {
    source.program.compose.push(...heads.program.compose)
    source.outputs.push(...heads.outputs)
  }
  const artifact = value(materializeModel(parts, options.pose))
  const collision = gameplay(floors, options.pose)
  return { source, parts, artifact, sites, collision }
}

/** Keep the P1 geometry and give the lid and all its side walls separate surface regions. */
export function styledCrate() {
  const source = modelSourceSchema.parse(crateSource())
  source.library = workshopV2.name
  const base = value(openModelSource(source, workshopV2))
  const keys = base.parts[0].solid.faces
    .filter((f) => f.key[0] === 'lift' && f.key[1] === 'sides')
    .map((f) => f.key)
  const cap = ['lift', 'cap', ['border', 'inner', top]]
  source.program.compose.push(
    {
      use: 'faces.attribute@1',
      options: { id: 'cover', input: 'finish', faces: { keys: [cap] }, name: 'role', value: 'cover' },
    },
    {
      use: 'faces.attribute@1',
      options: {
        id: 'paint',
        input: 'cover',
        faces: { from: 'cover', output: 'faces' },
        name: 'material',
        value: 'paint',
      },
    },
    {
      use: 'faces.attribute@1',
      options: {
        id: 'wall',
        input: 'paint',
        faces: { keys: z.json().parse(keys) },
        name: 'material',
        value: 'metal',
      },
    },
  )
  source.outputs[0] = 'wall'
  const { parts } = value(openModelSource(source, workshopV2))
  const artifact = value(materializeModel(parts, 0))
  const collision: Assembly = {
    id: 'casing',
    children: [
      { id: 'left', position: [-6.3, -4, 0], shape: 'outer', color: '#ffffff' },
      { id: 'right', position: [6.3, -4, 0], shape: 'outer', color: '#ffffff' },
      { id: 'front', position: [0, -4, 3.25], shape: 'end', color: '#ffffff' },
      { id: 'back', position: [0, -4, -3.25], shape: 'end', color: '#ffffff' },
    ],
  }
  return {
    source,
    parts,
    artifact,
    sites: [],
    collision: value(
      combineAssembly(collision, {
        outer: boxSolid('outer', [11.4, 4, 9]),
        end: boxSolid('end', [1.2, 4, 2.5]),
      }),
    ),
  }
}
