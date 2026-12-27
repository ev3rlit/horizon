// Independent of the reference's expected fields. The same inputs can later feed a partial evaluator.
import { z } from 'zod'
import {
  combineAssembly,
  compileModelSource,
  evaluateModelCandidate,
  openModelMaterializer,
  type ModelCandidate,
  type ArtifactMesh,
  type Solid,
  modelSourceSchema,
  observeModel,
  readModelInputs,
  selectModelFaces,
  workshopV2,
  boxSolid,
  type Assembly,
  type AssemblyLeaf,
  type ModelFact,
  type ModelInputCut,
  type SolidPart,
  type ModelArtifact,
} from '../../packages/engine/src/modeling/index.js'
import { compile, inputs } from '../../packages/engine/src/operation/index.js'
import { EngineFault, attempt, issue, type Result } from '../../packages/engine/src/result.js'
import { modelWorld, type Mesh } from '../../packages/rendering/src/scene/index.js'
import { armorSource } from './armor.js'

export type Asset = 'B04' | 'B05'
export type Panel = { color: string; offsetX: number; lift: number; width: number }
export const initial: Panel = { color: '#315C84', offsetX: 0, lift: 0.5, width: 10 }
export type ShipOptions = {
  cockpitX?: number
  missingCockpit?: boolean
  noMain?: boolean
  noDetail?: boolean
  fixedMount?: boolean
}
export function read<T>(out: Result<T>) {
  if (!out.ok) throw new EngineFault(out.error)
  return out.value
}
function exact(path: string, value: unknown): ModelFact {
  return { path: [path], unit: 'exact', value }
}

function panel(width: number, lift: number) {
  const src = modelSourceSchema.parse(armorSource('edited', width))
  src.library = workshopV2.name
  for (const step of src.program.compose) {
    const opts = step.options
    if (opts.id === 'port') opts.position = [0, 0, 0]
    if (opts.id === 'lift') opts.distance = lift
  }
  src.outputs = ['finish']
  return src
}
const schema = {
  sites: z.array(
    z.object({ site: z.array(z.string()), position: z.tuple([z.number(), z.number(), z.number()]) }),
  ),
}
const rowPlan = read(compile(inputs(schema).sites, { inputs: schema }))
const selected = 'p15_15'
const place = (n: number) => 'p' + (n % 32) + '_' + Math.floor(n / 32)

// Change the bound rows, not the number of authored calls. A changed cap can share the entire inset.
function openPass(previous?: ReturnType<typeof caches>) {
  const current = caches()
  const created: string[] = []
  function evaluate(doc: unknown, defs: typeof workshopV2, revision: number) {
    const plan = read(compileModelSource(doc, defs, revision))
    const before = previous?.plans.get(plan.source.id)
    const next = read(before ? before.next(plan) : evaluateModelCandidate(plan))
    current.plans.set(plan.source.id, next)
    return next.model
  }
  function fixed(name: string, create: () => Solid) {
    let shape = previous?.fixed.get(name)
    if (!shape) {
      shape = create()
      created.push(name)
    }
    current.fixed.set(name, shape)
    return shape
  }
  return { evaluate, fixed, current, created }
}
function caches() {
  return { plans: new Map<string, ModelCandidate>(), fixed: new Map<string, Solid>() }
}
type Pass = ReturnType<typeof openPass>
function structure(edit: Panel, revision: number, pass: Pass) {
  const src = panel(edit.width, initial.lift)
  src.id = 'structure'
  const sites = Array.from({ length: 1024 }, (_, n) => {
    const id = place(n)
    return {
      site: [id],
      position: [12 * (n % 32) + (id === selected ? edit.offsetX : 0), 0, 8 * Math.floor(n / 32)],
    }
  })
  const separate = edit.lift !== initial.lift
  const rows = (id: string, input: string, group: typeof sites) => ({
    use: 'part.instances@1',
    options: { id, input, bindings: { sites: group }, operation: rowPlan.document },
  })
  const calls: unknown[] = [
    ...src.program.compose,
    rows(
      'grid',
      'finish',
      sites.filter((row) => !separate || row.site[0] !== selected),
    ),
  ]
  if (separate)
    calls.push(
      {
        use: 'face.extrude@1',
        options: {
          id: 'personal',
          input: 'border',
          faces: { from: 'border', output: 'inner' },
          distance: edit.lift,
        },
      },
      {
        use: 'part.attribute@1',
        options: { id: 'panel', input: 'personal', name: 'role', value: 'mechanical-part' },
      },
      rows(
        'single',
        'panel',
        sites.filter((row) => row.site[0] === selected),
      ),
    )
  const evaluated = pass.evaluate(
    {
      ...src,
      program: { version: 1, compose: calls },
      outputs: separate ? ['grid', 'single'] : ['grid'],
    },
    workshopV2,
    revision,
  )
  const bySite = new Map(evaluated.parts.map((part) => [part.placements![0][0], part]))
  const parts = sites.map(({ site: [id] }) => {
    const part = bySite.get(id)!
    return { ...part, id, color: id === selected ? edit.color : initial.color }
  })
  const facts = [
    exact(
      'calls',
      evaluated.plan.source.program.compose.map(({ options }) => options.id),
    ),
    exact(
      'selection',
      evaluated.selections.map(({ call, output, selection }) => [
        call,
        output,
        selection.faces.map((f) => f.key),
      ]),
    ),
    exact(
      'origins',
      sites.map(({ site: [id] }) => [id, bySite.get(id)!.id]),
    ),
  ]
  return { parts, facts, target: selected }
}

const facing = { space: 'local', axis: [0, 1, 0], minDot: 0.999999, expect: 'one' } as const
function ship(edit: Panel, revision: number, options: ShipOptions, pass: Pass) {
  const cockpitX = options.cockpitX ?? 10.25
  const plate = pass.evaluate(panel(edit.width, edit.lift), workshopV2, revision).parts[0]
  const hull = pass.evaluate(
    {
      kind: 'modeling.source',
      version: 1,
      unit: 'm',
      angle: 'rad',
      seed: 42,
      library: workshopV2.name,
      id: 'ship',
      program: {
        version: 1,
        compose: [
          { use: 'shape.box@1', options: { id: 'body', width: 28, height: 4, depth: 20 } },
          {
            use: 'edge.bevel@1',
            options: {
              id: 'bevel',
              input: 'body',
              edges: 'all',
              distance: 0.2,
              segments: 1,
              junction: 'triangle',
            },
          },
          {
            use: 'part.attribute@1',
            options: { id: 'hull', input: 'bevel', name: 'role', value: 'primary-hull' },
          },
          {
            use: 'faces.attribute@1',
            options: {
              id: 'deck',
              input: 'hull',
              name: 'role',
              value: 'detail-zone',
              faces: { keys: [['body', 'face', '+Y']] },
            },
          },
        ],
      },
      outputs: ['deck'],
    },
    workshopV2,
    revision,
  ).parts[0]
  const mounts: NonNullable<AssemblyLeaf['anchors']> = {}
  function child(id: string, x: number, y: number, z: number, shape: string): AssemblyLeaf {
    mounts[id] = { position: [id === 'port' && options.fixedMount ? -6 : x, 2, z], axis: [0, 1, 0] }
    return {
      id,
      shape,
      position: [x, y, z],
      color: id === 'port' ? edit.color : initial.color,
      anchors: { base: { position: [0, 2 - y, 0], axis: [0, -1, 0] } },
    }
  }
  const source: Assembly = {
    id: 'ship',
    children: [
      { id: 'hull', shape: 'body', color: '#75859A', anchors: mounts },
      { id: 'armor', children: [child('port', -6 + edit.offsetX, 4, 0, 'plate')] },
      child('engine', 6, 3, -5, 'shell'),
      child('radiator', 4, 3, 7, 'fin'),
      child('cockpit', cockpitX, 3, -5, 'shell'),
    ],
    attachments: [['armor', 'port'], ['engine'], ['radiator'], ['cockpit']].map((part) => ({
      from: { part: ['hull'], anchor: part.at(-1)! },
      to: { part, anchor: 'base' },
    })),
    clearances: [{ kind: 'parallelCylinders', left: ['engine'], right: ['cockpit'], minimum: 0.25 }],
  }
  if (options.missingCockpit) source.children.pop()
  const assembled = read(
    combineAssembly(source, {
      plate: plate.solid,
      body: hull.solid,
      shell: pass.fixed('shell', () => boxSolid('shell', [3.2, 2, 2.4])),
      fin: pass.fixed('fin', () => boxSolid('fin', [2, 2, 2])),
    }),
  )
  const main = read(selectModelFaces(hull, facing)).faces.filter(
    (f) => !options.noMain && f.role === 'detail-zone',
  )
  const requireZone = (zone: string) => {
    throw new EngineFault(
      issue('model.missing', { kind: 'rejection', phase: 'validation', path: ['ship', 'hull', zone] }),
    )
  }
  if (!main.length) requireZone('placement')
  const radii = assembled.parts
    .filter((p) => ['ship/engine', 'ship/cockpit'].includes(p.id))
    .map((p) => ({ id: p.id, x: p.matrix[9], z: p.matrix[11], radius: 2 }))
  const detail = [
    [0, 6],
    [6, -5],
    [cockpitX, -5],
  ].map(([x, z]) => ({
    x,
    z,
    blockedBy: options.noDetail
      ? 'reserved'
      : (radii.find((r) => (x - r.x) ** 2 + (z - r.z) ** 2 <= (r.radius + 0.1) ** 2)?.id ?? null),
  }))
  if (!detail.some((d) => !d.blockedBy)) requireZone('detail-zone')
  const parts: SolidPart[] = assembled.parts.map((p) => ({
    ...p,
    ...(p.id === 'ship/hull'
      ? { role: hull.role }
      : p.id === 'ship/armor/port'
        ? { role: plate.role }
        : {}),
  }))
  const facts: ModelFact[] = [
    exact(
      'selection',
      main.map((f) => f.key),
    ),
    exact('reserved', radii),
    exact('detail-zone', detail),
    exact(
      'attachments',
      assembled.attachments.map((a) => [a.from, a.to]),
    ),
    { path: ['distance'], unit: 'm', value: assembled.attachments.map((a) => a.distance) },
    { path: ['angle'], unit: 'rad', value: assembled.attachments.map((a) => a.angle) },
    { path: ['gap'], unit: 'm', value: assembled.clearances.map((a) => a.gap) },
  ]
  return { parts, facts, target: 'ship/armor/port' }
}

function meshFacts(artifact: ModelArtifact): ModelFact[] {
  const facts: ModelFact[] = [
    exact('displayInput', artifact.revision),
    exact('losses', artifact.losses),
    exact(
      'draws',
      artifact.instances.map((i) => [i.part, i.material ?? null, i.mesh.id]),
    ),
    { path: ['tints'], unit: 'normalized', value: artifact.instances.flatMap((i) => i.tint) },
  ]
  for (const mesh of artifact.meshes) {
    facts.push(
      exact(mesh.id, [mesh.vertices, mesh.faces, mesh.faceRoles ?? [], Array.from(mesh.indices)]),
      { path: [mesh.id, 'xyz'], unit: 'm', value: Array.from(mesh.positions) },
      { path: [mesh.id, 'uv'], unit: 'normalized', value: Array.from(mesh.uvs ?? []) },
      { path: [mesh.id, 'normals'], unit: 'normalized', value: Array.from(mesh.normals) },
    )
  }
  return facts
}

export function generateAsset(asset: Asset, edit: Panel, revision: number, options: ShipOptions = {}) {
  return openAssetPreview(asset, 'full')(edit, revision, options)
}

/** A host-owned comparison branch. Each successful revision replaces just this view's previous cut. */
export function openAssetPreview(asset: Asset, mode: 'partial' | 'full') {
  let previous: ReturnType<typeof caches> | undefined
  const materialize = openModelMaterializer()
  const reuse = new WeakMap<ArtifactMesh, Mesh>()
  return (edit: Panel, revision: number, options: ShipOptions = {}) =>
    attempt(() => {
      const partial = mode === 'partial'
      const pass = openPass(partial ? previous : undefined)
      const scope = { id: 'preview/' + asset, generation: 1 }
      const cut: ModelInputCut = {
        scope,
        baseRevision: Math.max(0, revision - 1),
        request: revision,
        seed: 42,
        precision: 'cpu64',
        quality: 'full',
        assets: [{ id: asset, version: '1' }],
        definition: workshopV2.contentId,
        stamps: ['edit', 'options'].map((name) => ({
          scope,
          at: revision,
          revision,
          source: [name],
          clock: 'author',
        })),
      }
      const input = read(readModelInputs(cut, { cut, values: { edit, options } }))!
      const built =
        asset === 'B04'
          ? structure(input.values.edit, revision, pass)
          : ship(input.values.edit, revision, input.values.options, pass)
      const drawn = (partial ? materialize : openModelMaterializer())(built.parts, revision)
      const artifact = read(drawn.result)
      const world = modelWorld(artifact, {
        id: asset,
        reuse: partial ? reuse : undefined,
        paint: (item) => ({
          program: 'standard',
          baseColor: item.tint,
          metallic: 0.38,
          roughness: 0.52,
        }),
      })
      const report = read(observeModel(input, built.parts, [...built.facts, ...meshFacts(artifact)]))
      const target = built.parts.find((p) => p.id === built.target)!
      const cap = target.solid.faces.find((f) => f.key[1] === 'cap')!
      const capY = target.matrix[10] + target.solid.vertices[cap.vertices[0]][1]
      const calls = [...pass.current.plans.values()].flatMap((p) =>
        p.trace.map((t) => ({ ...t, document: p.model.plan.source.id })),
      )
      const cost = { calls, fixed: pass.created, meshes: drawn.created }
      if (partial) previous = pass.current
      return {
        report,
        artifact,
        world,
        cost,
        target: { color: target.color, position: target.matrix.slice(9), capY },
      }
    })
}
