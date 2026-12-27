// node --import tsx examples/procedural-modeling/p3-project.ts --save <new-directory>
// node --import tsx examples/procedural-modeling/p3-project.ts --reopen <directory>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { checkTree, freeze, sameData } from '../../packages/engine/src/declarations.js'
import { compareModelEvaluations, workshopV2 } from '../../packages/engine/src/modeling/index.js'
import { EngineFault, issue } from '../../packages/engine/src/result.js'
import { assets, edits } from '../../docs/features/procedural-modeling/verification/p3-reference.mts'
import { generateAsset, openAssetPreview, initial, read, type Asset, type Panel } from './p3-assets.js'

// The generator owns invariant dimensions and versions. Its user arguments are stored
// independently of expanded calls, draw IDs, grid rows and intermediate meshes.
const fixed = {
  kind: 'modeling.project',
  version: 1,
  unit: 'm',
  angle: 'rad',
  seed: 42,
  definitions: {
    library: 'workshop@2',
    contentId: 'everlight.modeling/2',
    generator: 'panelAssembly@1',
  },
  panel: { model: 'armor@1', finish: 'paint@1', height: 4, depth: 6, bevel: 0.2, inset: 0.2 },
} as const
const pin = <T>(expected: T) =>
  z.custom<T>((value) => sameData(value, expected), 'Unknown definition or asset version')
const target = { B04: 'p15_15', B05: 'ship/armor/port' } as const
const grid = { count: [32, 32], step: [12, 8], outputs: { panel: 'armor@1' } } as const
const ship = {
  outputs: {
    hull: 'deck@1',
    armor: 'armor@1',
    engine: 'shell@1',
    radiator: 'fin@1',
    cockpit: 'shell@1',
  },
  attachment: 'base@1',
  detail: 'detail-zone@1',
  clearance: 0.25,
} as const
const common = {
  header: pin(fixed),
  revision: z.int().nonnegative(),
  version: z.literal('1'),
  shared: z.strictObject({
    width: z.number().positive(),
    lift: z.literal(initial.lift),
    offsetX: z.literal(initial.offsetX),
    color: z.literal(initial.color),
  }),
}
const local = z.strictObject({
  lift: z.number().positive().optional(),
  offsetX: z.number().optional(),
  color: z
    .string()
    .regex(/^#[a-f\d]{6}$/i)
    .optional(),
})
const projectSchema = z.discriminatedUnion('asset', [
  z.strictObject({
    ...common,
    asset: z.literal('B04'),
    assembly: pin(grid),
    overrides: z.strictObject({ [target.B04]: local.optional() }),
  }),
  z.strictObject({
    ...common,
    asset: z.literal('B05'),
    assembly: z.strictObject({ recipe: pin(ship), cockpitX: z.number() }),
    overrides: z.strictObject({ [target.B05]: local.optional() }),
  }),
])
export type PanelProject = z.infer<typeof projectSchema>
type Field = keyof Panel | 'cockpitX'
const fields = z.enum(['width', 'color', 'offsetX', 'lift', 'cockpitX'])
const editSchema = z.strictObject({
  document: z.enum(['B04', 'B05']),
  revision: z.int().nonnegative(),
  field: fields,
  placement: z.array(z.string().min(1)),
  before: z.union([z.number(), z.string()]),
  value: z.union([z.number(), z.string()]),
})

function checked(input: unknown) {
  checkTree(input)
  const parsed = projectSchema.parse(input)
  if (
    parsed.header.definitions.library !== workshopV2.name ||
    parsed.header.definitions.contentId !== workshopV2.contentId
  )
    reject('definition', ['header', 'definitions'])
  return freeze(structuredClone(parsed))
}
function reject(code: string, path: string[]): never {
  throw new EngineFault(issue('model.' + code, { phase: 'validation', kind: 'rejection', path }))
}
function args(p: PanelProject) {
  const override = p.asset === 'B04' ? p.overrides[target.B04] : p.overrides[target.B05]
  return {
    panel: { ...p.shared, ...override },
    options: p.asset === 'B05' && p.assembly.cockpitX !== 10.25 ? { cockpitX: p.assembly.cockpitX } : {},
  }
}

/** Author the initial or edited source using only the requested changes, never the expected outputs. */
export function panelProject(asset: Asset, revision: 0 | 3) {
  const changes: Partial<Panel> = {}
  for (const edit of edits(assets.find((a) => a.id === asset)!)) {
    if (edit.revision > revision) break
    Object.assign(changes, { [edit.field]: edit.value })
  }
  return checked({
    header: fixed,
    asset,
    version: '1',
    revision,
    shared: initial,
    assembly: asset === 'B04' ? grid : { recipe: ship, cockpitX: 10.25 },
    overrides: revision ? { [target[asset]]: changes } : {},
  })
}

/** Resolve displayed placements to compact source paths, preserving the shared/individual distinction. */
export function projectArgument(p: PanelProject, placement: readonly string[], field: Field) {
  const id = placement.join('/')
  const isPanel =
    p.asset === 'B04'
      ? placement.length === 1 && /^p([0-9]|[12][0-9]|3[01])_([0-9]|[12][0-9]|3[01])$/.test(id)
      : sameData(placement, target.B05.split('/'))
  if (field === 'cockpitX') {
    if (p.asset !== 'B05' || !sameData(placement, ['ship', 'cockpit']))
      reject('selectionOwner', ['assembly', 'cockpitX'])
    return { path: ['assembly', 'cockpitX'], before: p.assembly.cockpitX, scope: 'assembly' as const }
  }
  if (!isPanel) reject('selectionOwner', ['overrides', id])
  if (field === 'width')
    return { path: ['shared', field], before: p.shared.width, scope: 'shared' as const }
  if (id !== target[p.asset]) reject('selectionOwner', ['overrides', id])
  return { path: ['overrides', id, field], before: args(p).panel[field], scope: 'placement' as const }
}

/** The editable project always publishes the full path until 04 accepts a candidate.
 * A mismatch drops the entire speculative session, including mesh and renderer caches. */
export function openComparedPreview(asset: Asset, fork = () => openAssetPreview(asset, 'partial')) {
  const full = openAssetPreview(asset, 'full')
  let partial = fork()
  return (...args: Parameters<typeof full>) => {
    const valid = full(...args)
    const candidate = partial(...args)
    if (!valid.ok) {
      partial = fork()
      return valid
    }
    const compared = candidate.ok
      ? compareModelEvaluations(valid.value.report, candidate.value.report)
      : candidate
    const comparison = compared.ok
      ? compared.value
      : { status: 'failed' as const, error: compared.error }
    if (comparison.status !== 'match') partial = fork()
    return { ok: true as const, value: { ...valid.value, comparison } }
  }
}

/** Isolate a preview per opening and publish only successful edits. A rejected edit keeps its original source. */
export function openPanelProject(input: unknown, mode: 'full' | 'partial' = 'full') {
  let source = checked(input)
  const compare = mode === 'partial' ? openComparedPreview(source.asset) : undefined
  const evaluate = (p: PanelProject) => {
    const { panel, options } = args(p)
    if (compare) return read(compare(panel, p.revision, options))
    return { ...read(generateAsset(p.asset, panel, p.revision, options)), comparison: undefined }
  }
  let result = evaluate(source)
  function edit(input: unknown) {
    checkTree(input)
    const e = editSchema.parse(input)
    if (e.document !== source.asset || e.revision !== source.revision) reject('stale', ['revision'])
    const { path, before, scope } = projectArgument(source, e.placement, e.field)
    if (before !== e.before) reject('stale', path)
    const candidate = structuredClone(source)
    candidate.revision++
    if (scope === 'shared') Object.assign(candidate.shared, { width: e.value })
    else if (scope === 'assembly') Object.assign(candidate.assembly, { cockpitX: e.value })
    else {
      const id = target[source.asset]
      const patch = { ...Reflect.get(candidate.overrides, id), [e.field]: e.value }
      if (e.value === Reflect.get(candidate.shared, e.field)) Reflect.deleteProperty(patch, e.field)
      if (Object.keys(patch).length) Reflect.set(candidate.overrides, id, patch)
      else Reflect.deleteProperty(candidate.overrides, id)
    }
    const next = checked(candidate)
    const updated = evaluate(next)
    source = next
    result = updated
    return { source, result, path }
  }
  return { read: () => ({ source, result }), edit }
}

const formats = ['json', 'yaml'] as const
function save(directory: string, doc: PanelProject, format: (typeof formats)[number]) {
  const path = join(directory, doc.asset + '-' + doc.revision + '.' + format)
  const text = format === 'json' ? JSON.stringify(doc, null, 2) + '\n' : stringify(doc)
  writeFileSync(path, text, { flag: 'wx' })
}

function verify(
  source: PanelProject,
  result: ReturnType<ReturnType<typeof openPanelProject>['read']>['result'],
) {
  const expected = { ...initial }
  for (const row of edits(assets.find((a) => a.id === source.asset)!)) {
    if (row.revision > source.revision) break
    Object.assign(expected, { [row.field]: row.value })
  }
  if (result.comparison?.status !== 'match')
    throw Error('Candidate diverged on project reopen ' + JSON.stringify(result.comparison))
  const reference = read(generateAsset(source.asset, expected, source.revision))
  const match = read(compareModelEvaluations(reference.report, result.report))
  if (match.status !== 'match') throw Error('Project diverged ' + JSON.stringify(match))
}

if (import.meta.main) {
  const [mode, directory] = process.argv.slice(2)
  if (!directory || !['--save', '--reopen'].includes(mode))
    throw Error('Use --save <new-directory> or --reopen <directory>')
  if (mode === '--save') mkdirSync(directory)
  for (const { id } of assets)
    for (const revision of [0, 3] as const)
      for (const format of formats) {
        const name = id + '-' + revision + '.' + format
        if (mode === '--save') {
          save(directory, panelProject(id, revision), format)
          continue
        }
        const bytes = readFileSync(join(directory, name), 'utf8')
        // Comparison only. Check the saved revision and its fourth edit against independent full builds.
        const session = openPanelProject(format === 'json' ? JSON.parse(bytes) : parse(bytes), 'partial')
        const { source, result } = session.read()
        if (source.asset !== id || source.revision !== revision)
          throw Error('Unexpected project ' + name)
        verify(source, result)
        const rows = [...edits(assets.find((a) => a.id === id)!)]
        for (const row of rows.slice(revision, 4)) {
          session.edit({
            document: id,
            revision: row.base,
            field: row.field,
            before: row.before,
            value: row.value,
            placement: row.target,
          })
        }
        const next = session.read()
        verify(next.source, next.result)
        if (revision === 3) save(directory, next.source, format)
        console.log(
          JSON.stringify({
            name,
            parts: result.artifact.instances.length,
            revision: next.source.revision,
            color: next.result.target.color,
          }),
        )
      }
}
