import { z } from 'zod'
import { checkTree, sameData } from '../../../engine/src/declarations'
import { declarationSource, declarationWriter } from '../../../engine/src/authoring'
import { EngineFault } from '../../../engine/src/result'
import { reject, type DocumentState } from '../model/edit'
import { PanelRegistry, verifiedPanel } from '../model/registry'
import type { BoundPanel } from '../panels'
import type { Notes } from '../model/package'
import { CanvasLibrary, recipeSchema, keyOf, nameOf, type Recipe } from './recipes'
import {
  mappingSchema,
  panelSchema,
  ref,
  type DefinitionRef,
  type PanelDefinition,
  type Mapping,
} from './definition'
import { linkedGame, rowsOf, type Binding } from './controls'
import { isNumeric } from '../../../engine/src/composition/model'
import { eventsFor, validateExample } from './candidates'
import { symbol } from './interaction'

const local = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
export const boundList = z
  .array(z.unknown())
  .min(1)
  .max(256)
  .transform((items) => items.map(verifiedPanel))
const versions = z.union([z.literal(1), z.literal(2)])
const envelope = z
  .strictObject({
    kind: z.literal('everlight.library'),
    version: versions,
    boundPanels: boundList.optional(),
    panels: z.array(panelSchema).max(256),
    canvases: z.array(recipeSchema).max(128),
    requires: z.strictObject({ panels: z.array(ref).max(1024), canvases: z.array(ref).max(128) }),
    inputs: z
      .array(
        z.strictObject({ canvas: ref, ports: z.record(local, z.enum(['entity', 'feature', 'text'])) }),
      )
      .max(128),
  })
  .refine((data) => (data.version === 2) === !!data.boundPanels, { path: ['version'] })
export type Kit = z.output<typeof envelope>
export const assignmentSchema = z.strictObject({
  canvas: ref,
  values: z.record(local, z.string().min(1).max(256)),
})
type Assignment = z.output<typeof assignmentSchema>
export type LibraryChange = {
  boundPanels?: BoundPanel[]
  panels?: PanelDefinition[]
  recipes?: Recipe[]
  mappings?: Mapping[]
  assignments?: Assignment[]
}
export type Inventory = Pick<
  Notes,
  'definitions' | 'boundPanels' | 'recipes' | 'mappings' | 'assignments'
>
const unique = (items: DefinitionRef[]) => [...new Map(items.map((i) => [nameOf(i), keyOf(i)])).values()]
export function exportKit({
  definitions: panels = [],
  boundPanels = [],
  recipes: canvases = [],
}: Inventory): Kit {
  const library = new CanvasLibrary(canvases, new PanelRegistry(panels, boundPanels))
  const inputs = canvases.map((canvas) => ({ canvas: keyOf(canvas), ports: library.get(canvas).inputs }))
  // Include explicit versions for host adapters as well as local dependencies.
  const requires = {
    panels: unique([
      ...panels.flatMap((p) => p.dependencies),
      ...canvases.flatMap((c) => library.get(c).members.map((m) => m.panel)),
    ]),
    canvases: unique(canvases.flatMap((c) => (c.base ? [c.base] : []))),
  }
  return envelope.parse({
    kind: 'everlight.library',
    version: boundPanels.length ? 2 : 1,
    ...(boundPanels.length && { boundPanels }),
    panels,
    canvases,
    inputs,
    requires,
  })
}
// Preserve the original ordering so the same selection yields the same file.
export function selectKit(
  { definitions = [], boundPanels = [], recipes = [] }: Inventory,
  selection: string,
) {
  if (selection === 'all') return exportKit({ definitions, boundPanels, recipes })
  const library = new CanvasLibrary(recipes, new PanelRegistry(definitions, boundPanels))
  const selected = new Set([selection])
  function visit(key: string) {
    if (selected.has(key)) return
    selected.add(key)
    collect(key)
  }
  function collect(key: string) {
    const recipe = recipes.find((t) => 'canvas:' + nameOf(t) === key)
    if (recipe) {
      if (recipe.base) visit('canvas:' + nameOf(recipe.base))
      for (const m of library.get(recipe).members) visit('panel:' + nameOf(m.panel))
    }
    const panel = definitions.find((t) => 'panel:' + nameOf(t) === key)
    for (const child of panel?.dependencies ?? []) visit('panel:' + nameOf(child))
  }
  collect(selection)
  const panels = definitions.filter((t) => selected.has('panel:' + nameOf(t)))
  const canvases = recipes.filter((t) => selected.has('canvas:' + nameOf(t)))
  const bound = boundPanels.filter((t) => selected.has('panel:' + nameOf(t)))
  if (!bound.length && !panels.length && !canvases.length)
    reject('library.selection', [], '내보낼 선언을 선택하세요.')
  return exportKit({ definitions: panels, boundPanels: bound, recipes: canvases })
}
export function readKit(data: unknown) {
  checkTree(data)
  if (!data || typeof data !== 'object' || !('kind' in data) || data.kind !== 'everlight.library')
    reject('library.format', ['kind'], '패널 공유에서 내보낸 라이브러리 파일을 선택하세요.')
  if (!('version' in data) || (data.version !== 1 && data.version !== 2))
    reject('library.version', ['version'], '지원하지 않는 공유 파일 버전입니다.')
  const parsed = envelope.safeParse(data)
  if (!parsed.success)
    reject(
      'library.format',
      parsed.error.issues[0].path.map(String),
      '공유 선언의 항목과 형식을 확인하세요.',
    )
  const kit = parsed.data
  const verified = exportKit({
    definitions: kit.panels,
    boundPanels: kit.boundPanels,
    recipes: kit.canvases,
  })
  if (!sameData(kit.requires, verified.requires) || !sameData(kit.inputs, verified.inputs))
    reject('library.metadata', ['requires'], '파일의 의존성 또는 공개 입력이 실제 선언과 다릅니다.')
  return kit
}
export type Choice = { id: string; label: string; options?: string[]; current: string }
function symbols(panel: PanelDefinition) {
  const all = new Map<string, Binding[]>()
  for (const { item } of rowsOf(panel).rows) {
    const b = item.binding,
      k = b && symbol(b)
    if (k && b) all.set(k, [...(all.get(k) ?? []), b])
  }
  return all
}
export function reviewKit(local: Inventory, game: DocumentState, data: unknown) {
  const kit = readKit(data)
  const reused: string[] = []
  function fresh<T extends DefinitionRef>(items: T[], existing: T[], group: string) {
    return items.filter((item) => {
      const name = nameOf(item)
      const prior = existing.find((t) => nameOf(t) === name)
      if (!prior) return true
      if (!sameData(prior, item))
        reject(
          'library.collision',
          [group, name],
          '같은 ID와 버전의 다른 선언이 있습니다. ' + name + ' · 새 ID나 버전으로 내보내세요.',
        )
      reused.push(name)
      return false
    })
  }
  const panels = fresh(kit.panels, local.definitions ?? [], 'panels')
  const boundPanels = fresh(kit.boundPanels ?? [], local.boundPanels ?? [], 'boundPanels')
  const recipes = fresh(kit.canvases, local.recipes ?? [], 'canvases')
  // All authoring paths share a single version namespace.
  new PanelRegistry(
    [...(local.definitions ?? []), ...panels],
    [...(local.boundPanels ?? []), ...boundPanels],
  )
  const entities = game.world.simulation?.game.entities ?? []
  const inputs: Choice[] = []
  const add = (id: string, label: string, prior: string, available: string[]) => {
    const options = [...new Set(available)]
    inputs.push({ id, label, options, current: options.includes(prior) ? prior : '' })
  }
  for (const panel of kit.panels) {
    const name = nameOf(panel),
      prior = local.mappings?.find((t) => nameOf(t.panel) === name)
    for (const [key, uses] of symbols(panel)) {
      const kind = key.startsWith('event.') ? '이벤트' : '컴포넌트'
      const options =
        kind === '이벤트'
          ? entities.flatMap((e) => eventsFor(game, e.id).map((t) => t.name))
          : entities.flatMap((e) => {
              const fields = linkedGame(game)!.fields(e.id)
              return [...new Set(fields.map((f) => f.ref.component))].filter((component) =>
                uses.every((b) =>
                  fields.some(
                    ({ ref, schema }) =>
                      ref.component === component &&
                      sameData(ref.path ?? [], b.path ?? []) &&
                      (b.source === 'runtime' ||
                        (b.source === 'computed') ===
                          (isNumeric(schema) && schema.computed !== undefined)),
                  ),
                ),
              )
            })
      const field = uses[0].component ?? uses[0].field!
      add(name + '/' + key, name + ' · ' + kind + ' ' + field, prior?.symbols[key] ?? field, options)
    }
  }
  for (const item of kit.inputs) {
    const name = nameOf(item.canvas),
      prior = local.assignments?.find((t) => nameOf(t.canvas) === name)
    for (const [pin, type] of Object.entries(item.ports)) {
      if (type === 'text') {
        inputs.push({
          id: name + '/' + pin,
          label: name + ' · 문자열 ' + pin,
          current: prior?.values[pin] ?? '',
        })
        continue
      }
      const kind = type === 'entity' ? '엔티티' : '구조물'
      const options =
        type === 'entity'
          ? entities.map((t) => t.id)
          : game.world.architecture.features.flatMap((f) => (f.id ? [f.id] : []))
      add(name + '/' + pin, name + ' · ' + kind + ' ' + pin, prior?.values[pin] ?? '', options)
    }
  }
  return { kit, panels, boundPanels, recipes, reused, inputs, game }
}
export type Review = ReturnType<typeof reviewKit>
export function planImport(review: Review, values: Record<string, string>) {
  const { kit, panels, boundPanels, recipes, inputs } = review
  const chosen = new Map<string, string>()
  for (const { id, current, options } of inputs) {
    const value = Object.hasOwn(values, id) ? values[id] : current
    if (!value?.trim() || value.length > 256 || (options && !options.includes(value)))
      reject('library.unbound', ['inputs', id], '미연결 입력의 대상을 선택하세요. ' + id)
    chosen.set(id, value)
  }
  const mappings = kit.panels
    .map((panel) => ({
      panel: keyOf(panel),
      symbols: Object.fromEntries(
        [...symbols(panel).keys()].map((k) => [k, chosen.get(nameOf(panel) + '/' + k)!]),
      ),
    }))
    .filter((m) => Object.keys(m.symbols).length)
  const assignments = kit.inputs
    .map(({ canvas, ports }) => ({
      canvas,
      values: Object.fromEntries(
        Object.keys(ports).map((k) => [k, chosen.get(nameOf(canvas) + '/' + k)!]),
      ),
    }))
    .filter((m) => Object.keys(m.values).length)
  // A name present somewhere in the world may be absent on the chosen entity.
  const registry = new PanelRegistry(kit.panels, kit.boundPanels)
  const library = new CanvasLibrary(kit.canvases, registry)
  function check(panel: DefinitionRef, port: string, target: string) {
    const definition = registry.get(panel.id, panel.version)
    validateExample(review.game, target, definition, port, mappings)
    for (const { item } of rowsOf(definition).rows) if (item.panel) check(item.panel, port, target)
  }
  for (const { canvas, values } of assignments) {
    const plan = library.get(canvas)
    for (const member of plan.members)
      for (const [port, name] of Object.entries(member.pins ?? {}))
        if (plan.inputs[name] === 'entity') {
          try {
            check(member.panel, port, values[name])
          } catch (error) {
            if (!(error instanceof EngineFault)) throw error
            const { code, message, path } = error.data
            reject(
              code,
              ['inputs', nameOf(canvas), name, ...path],
              name + ' · ' + values[name] + ' — ' + (message ?? code),
            )
          }
        }
  }
  return { panels, boundPanels, recipes, mappings, assignments }
}

const document = z.strictObject({
  world: z
    .string()
    .min(1)
    .max(4096)
    .refine((s) => !s.split('/').some((v) => !v || v === '.' || v === '..' || /[\\:\0]/.test(v))),
  mappings: z.array(mappingSchema).max(256),
  assignments: z.array(assignmentSchema).max(128),
})
const stored = z
  .strictObject({
    kind: z.literal('everlight.authoring'),
    version: versions,
    project: z.string().min(1),
    library: envelope,
    documents: z.array(document).max(1024),
  })
  .refine((data) => data.version === data.library.version, { path: ['version'] })
export type Collection = z.output<typeof stored>
export function parseProject(text: string, project: string) {
  const doc = declarationSource(text, 'json').read()
  if (!doc.ok) throw new EngineFault(doc.error)
  const data = stored.parse(doc.value)
  if (data.project !== project)
    reject('library.project', ['project'], '다른 프로젝트의 설정입니다. 공유 파일을 가져오세요.')
  readKit(data.library)
  const used = new Set<string>()
  const registry = new PanelRegistry(data.library.panels, data.library.boundPanels)
  const canvases = new CanvasLibrary(data.library.canvases, registry)
  for (const entry of data.documents) {
    if (used.has(entry.world))
      reject('library.world', ['documents', entry.world], '같은 월드가 두 번 선언되었습니다.')
    used.add(entry.world)
    validateConnections(entry, canvases, registry)
  }
  return data
}
export function validateConnections(
  data: Pick<Inventory, 'mappings' | 'assignments'>,
  canvases: CanvasLibrary,
  registry: PanelRegistry,
) {
  const mapped = new Set<string>(),
    assigned = new Set<string>()
  for (const m of data.mappings ?? []) {
    const id = nameOf(m.panel)
    const fields = symbols(registry.get(m.panel.id, m.panel.version))
    if (mapped.has(id) || Object.keys(m.symbols).some((k) => !fields.has(k)))
      reject('library.mapping', ['mappings', id], '중복 또는 알 수 없는 패널 연결입니다.')
    mapped.add(id)
  }
  for (const a of data.assignments ?? []) {
    const inputs = canvases.get(a.canvas).inputs,
      id = nameOf(a.canvas)
    if (assigned.has(id) || Object.keys(a.values).some((k) => !Object.hasOwn(inputs, k)))
      reject('library.assignment', ['assignments', id], '중복 또는 알 수 없는 캔버스 입력입니다.')
    assigned.add(id)
  }
}
export function forDocument(data: Collection, world: string): Inventory {
  const { panels, boundPanels, canvases } = data.library
  const record = data.documents.find((d) => d.world === world)
  return {
    ...(panels.length && { definitions: panels }),
    ...(boundPanels && { boundPanels }),
    ...(canvases.length && { recipes: canvases }),
    ...(record?.mappings.length && { mappings: record.mappings }),
    ...(record?.assignments.length && { assignments: record.assignments }),
  }
}
// The project owns published versions. Layout files may add local drafts, but
// loading a layout (or undoing one) cannot hide or redefine a published key.
export function withPublished(notes: Notes, project?: Inventory): Notes {
  if (!project) return notes
  const keep = <T>(saved: T[], local: T[] = [], key: (value: T) => string) => {
    const index = new Map(saved.map((t) => [key(t), t]))
    const more = local.filter((t) => {
      const previous = index.get(key(t))
      if (!previous) return true
      if (!sameData(previous, t))
        reject(
          'library.collision',
          [key(t)],
          '프로젝트에 다른 내용으로 등록되어 있습니다. 패널 공유에서 연결과 버전을 확인하세요. ' +
            key(t),
        )
      return false
    })
    return [...saved, ...more]
  }
  return {
    ...notes,
    ...(project.definitions && { definitions: keep(project.definitions, notes.definitions, nameOf) }),
    ...(project.boundPanels && { boundPanels: keep(project.boundPanels, notes.boundPanels, nameOf) }),
    ...(project.recipes && { recipes: keep(project.recipes, notes.recipes, nameOf) }),
    ...(project.mappings && {
      mappings: keep(project.mappings, notes.mappings, (t) => nameOf(t.panel)),
    }),
    ...(project.assignments && {
      assignments: keep(project.assignments, notes.assignments, (t) => nameOf(t.canvas)),
    }),
  }
}
export function projectText(project: string, world: string, notes: Inventory, prior?: Collection) {
  // Opening a layout from elsewhere cannot replace previously published revisions.
  if (prior) {
    const ensure = <T extends DefinitionRef>(saved: T[], next: T[] = []) => {
      for (const old of saved)
        if (!next.some((n) => nameOf(n) === nameOf(old) && sameData(old, n)))
          reject(
            'library.replace',
            [nameOf(old)],
            '기존 버전을 덮어쓸 수 없습니다. 프로젝트를 다시 열고 공유 파일을 가져오세요.',
          )
    }
    ensure(prior.library.panels, notes.definitions)
    ensure(prior.library.boundPanels ?? [], notes.boundPanels)
    ensure(prior.library.canvases, notes.recipes)
  }
  const documents = [
    ...(prior?.documents.filter((d) => d.world !== world) ?? []),
    { world, mappings: notes.mappings ?? [], assignments: notes.assignments ?? [] },
  ]
  const library = exportKit(notes)
  const data = stored.parse({
    kind: 'everlight.authoring',
    version: library.version,
    project,
    library,
    documents,
  })
  const text = declarationWriter('json')(data)
  if (!text.ok) throw new EngineFault(text.error)
  parseProject(text.value, project)
  return text.value
}
export function updateLibrary(notes: Notes, change: LibraryChange): Notes {
  const { panels: added = [], boundPanels = [], recipes = [], mappings = [], assignments = [] } = change
  const merged = <T>(prior: T[] | undefined, items: T[], name: (i: T) => string) => [
    ...(prior ?? []).filter((m) => !items.some((v) => name(v) === name(m))),
    ...items,
  ]
  return {
    ...notes,
    ...(boundPanels.length && { boundPanels: [...(notes.boundPanels ?? []), ...boundPanels] }),
    ...(added.length && { definitions: [...(notes.definitions ?? []), ...added] }),
    ...(recipes.length && { recipes: [...(notes.recipes ?? []), ...recipes] }),
    ...(mappings.length && { mappings: merged(notes.mappings, mappings, (m) => nameOf(m.panel)) }),
    ...(assignments.length && {
      assignments: merged(notes.assignments, assignments, (m) => nameOf(m.canvas)),
    }),
  }
}
