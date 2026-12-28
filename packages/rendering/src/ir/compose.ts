import { compact, freeze, same } from './data'
import { fail } from './fault'
import type {
  Capability,
  Cycle,
  DebugView,
  Document,
  Edit,
  Feature,
  Id,
  Implementation,
  Lever,
  Material,
  Module,
  Order,
  Parameter,
  Pass,
  Resource,
  Slot,
} from './types'

/** Replaces the part with the same id. */
export type Override<T> = Readonly<{ kind: 'override'; part: T }>
/** What an id can belong to. Parts of different kinds may share one. */
export type PartKind =
  | 'feature'
  | 'material'
  | 'implementation'
  | 'resource'
  | 'pass'
  | 'module'
  | 'slot'
  | 'cycle'
  | 'view'
  | 'lever'
/** Takes the part with this id away. */
export type Remove = Readonly<{ kind: 'remove'; id: Id; of?: PartKind }>
export type Parts<T> = T | readonly Parts<T>[]
export type Change<T> = Parts<T | Override<T> | Remove>

/** The parts in a group, however deep they are nested. */
export type Flat<P> = P extends readonly (infer Inner)[] ? Flat<Inner> : P

/** Groups parts of any kinds so that they can be passed on as one. A group is itself a part, and
 * an empty group changes nothing. */
export const compose = <const P extends readonly Parts<object>[]>(
  ...parts: P
): readonly Flat<P[number]>[] => Object.freeze(flat<object>(parts)) as readonly Flat<P[number]>[]
const flat = <T>(parts: Parts<T>): T[] =>
  Array.isArray(parts) ? (parts as readonly Parts<T>[]).flatMap(flat<T>) : [parts as T]

/** Marks a part as a deliberate replacement of the part with the same id. */
export const override = <T extends object>(part: T): Override<T> => freeze({ kind: 'override', part })
/** Takes the part with this id out of a composition. `of` says which part is meant when, for
 * example, a pass and its texture share the id. */
export const remove = (id: Id, of?: PartKind): Remove => freeze(compact({ kind: 'remove', id, of }))

type Marked = Readonly<{ kind?: string }>
const isOverride = <T>(part: T | Override<T> | Remove): part is Override<T> =>
  (part as Marked).kind === 'override'
const isRemove = (part: unknown): part is Remove => (part as Marked).kind === 'remove'

/** Applies additions, replacements and removals in order. The same id twice is an error
 * unless the author said `override`, because a silent winner hides a mistake. */
class Table<T extends Readonly<{ id: Id }>> {
  readonly items = new Map<Id, T>()
  readonly edits: Edit[] = []
  constructor(
    readonly what: string,
    readonly path: readonly (string | number)[],
    readonly origin = new Map<Id, string>(),
  ) {}

  /** `shared` accepts a part that is there already, word for word: documents that are combined
   * do not know of each other and may contain the same features. */
  add(item: T, from: string, shared = false) {
    const known = this.items.get(item.id)
    if (known && shared && same(meaning(known), meaning(item))) return
    if (known)
      fail(
        'duplicate',
        [...this.path, item.id],
        shared
          ? `${this.what} already contains a different ${item.id}. Use override(...) to replace it, or remove one of the two`
          : `${this.what} already contains ${item.id}. Use override(...) to replace it`,
        { id: item.id, from, previous: this.origin.get(item.id) ?? null },
        'validation',
      )
    this.items.set(item.id, item)
    this.note('add', item.id, from)
  }
  replace(item: T, from: string) {
    this.expect(item.id, 'override', from)
    // A Map keeps the position of the original, so an override does not reorder passes.
    this.items.set(item.id, item)
    this.note('override', item.id, from)
  }
  remove(id: Id, from: string) {
    this.expect(id, 'remove', from)
    this.items.delete(id)
    this.note('remove', id, from)
  }
  private expect(id: Id, action: string, from: string) {
    if (!this.items.has(id))
      fail(
        'unknownPart',
        [...this.path, id],
        `${this.what} has no ${id} to ${action}`,
        { id, from, known: [...this.items.keys()].slice(0, 64) },
        'validation',
      )
  }
  private note(action: Edit['action'], id: Id, from: string) {
    this.origin.set(id, from)
    this.edits.push({ action, id, from })
  }
}

const passesOf = (item: Feature): Id[] =>
  item.implementations.flatMap(({ passes = [] }) => passes.map((pass) => pass.id))
/** Where a feature came from does not make it another one. */
const meaning = (item: object) => ({ ...item, edits: undefined })

// ---------------------------------------------------------------- documents

export type DocumentPart = Feature | Material | Document | Order

/** Combines features, materials, orders and whole documents into one rendering document. Documents
 * may repeat the same feature, but two different ones need `override`. */
export function define(id: Id, ...parts: readonly Change<DocumentPart>[]): Document {
  const table = new Table<Feature | Material>(`Rendering document ${id}`, [id])
  const history: Edit[] = []
  const orders: Order[] = []
  /** Ids that came with a document and not from the author of this one. */
  const inherited = new Set<Id>()
  /** Passes of features that were removed or replaced. An order must not go on naming them. */
  const dropped = new Set<Id>()
  const drop = (item: Feature | Material | undefined) => {
    if (item?.kind === 'feature') for (const pass of passesOf(item)) dropped.add(pass)
  }
  const each = (part: DocumentPart, from: string, apply: 'add' | 'replace') => {
    if (part.kind === 'rendering') {
      for (const item of [...part.features, ...part.materials]) {
        if (apply === 'add') table.add(item, `${from}/${part.id}`, true)
        else {
          drop(table.items.get(item.id))
          table.replace(item, `${from}/${part.id}`)
        }
        inherited.add(item.id)
      }
      for (const item of part.orders ?? []) each(item, from, 'add')
      for (const edit of part.edits ?? [])
        if (edit.action !== 'add') history.push({ ...edit, from: `${from}/${edit.from}` })
    } else if (part.kind === 'feature' || part.kind === 'material') {
      if (apply === 'add') table.add(part, from, inherited.has(part.id))
      else {
        drop(table.items.get(part.id))
        table.replace(part, from)
      }
    } else if (part.kind === 'order' && apply === 'add') {
      if (!orders.some((known) => same(known, part))) orders.push(part)
    } else
      fail(
        'part',
        [id],
        part.kind === 'order'
          ? 'An order has no id that something else could replace'
          : 'A rendering document is made of features, materials, orders and other documents',
        { kind: (part as Marked).kind ?? null },
        'validation',
      )
  }
  for (const part of flat(parts))
    if (isRemove(part)) {
      const found = table.items.get(part.id)
      if (part.of !== undefined && found?.kind !== part.of) noKind(part, id, found ? [found.kind] : [])
      drop(found)
      table.remove(part.id, id)
    } else if (isOverride(part)) for (const item of flat(part.part)) each(item, id, 'replace')
    else each(part, id, 'add')
  const items = [...table.items.values()]
  const passes = new Set(items.flatMap((item) => (item.kind === 'feature' ? passesOf(item) : [])))
  const left = orders
    .map((item) => ({ ...item, passes: item.passes.filter((p) => passes.has(p) || !dropped.has(p)) }))
    .filter((item) => item.passes.length > 1)
  return freeze({
    kind: 'rendering',
    version: 1,
    id,
    features: items.filter((item) => item.kind === 'feature'),
    materials: items.filter((item) => item.kind === 'material'),
    ...(left.length && { orders: left }),
    edits: [...history, ...table.edits],
  })
}

// ---------------------------------------------------------------- features

type Leaf = Resource | Pass | Module | Slot | Cycle | DebugView | Lever
export type FeaturePart = Leaf | Implementation
const kindOf = {
  resources: 'resource',
  passes: 'pass',
  modules: 'module',
  slots: 'slot',
  cycles: 'cycle',
  views: 'view',
  levers: 'lever',
} as const satisfies Record<string, PartKind>
const fields = ['resources', 'passes', 'modules', 'slots', 'cycles', 'views', 'levers'] as const
type Field = (typeof fields)[number]

/** Finds the lists that a removal concerns. Without a kind it must not be able to mean two. */
function fieldsToRemove(part: Remove, from: string, holds: (field: Field) => boolean): Field[] {
  const found = fields.filter(
    (field) => holds(field) && (part.of === undefined || part.of === kindOf[field]),
  )
  if (part.of !== undefined && !found.length)
    noKind(
      part,
      from,
      fields.filter(holds).map((field) => kindOf[field]),
    )
  if (found.length > 1)
    severalKinds(
      part,
      from,
      found.map((field) => kindOf[field]),
    )
  return found
}
function noKind({ id, of }: Remove, from: string, kinds: readonly PartKind[]): never {
  return fail(
    'unknownPart',
    [from, id],
    `There is no ${of} ${id} to remove${kinds.length ? `, only a ${kinds.join(' and a ')}` : ''}`,
    { id, of, kinds },
    'validation',
  )
}
function severalKinds({ id }: Remove, from: string, kinds: readonly PartKind[]): never {
  return fail(
    'ambiguousPart',
    [from, id],
    `${id} is a ${kinds.join(' and a ')}. Say which one to remove, for example remove('${id}', '${kinds.at(-1)}')`,
    { id, kinds },
    'validation',
  )
}

function fieldOf(part: FeaturePart): Field | null {
  if ('kind' in part) {
    if (part.kind === 'texture' || part.kind === 'buffer') return 'resources'
    if (part.kind === 'pass') return 'passes'
    if (part.kind === 'module') return 'modules'
    if (part.kind === 'slot') return 'slots'
    if (part.kind === 'cycle') return 'cycles'
  }
  if ('show' in part) return 'views'
  if ('controls' in part) return 'levers'
  return null
}

/** One table per kind of part: a resource and the pass that makes it may share an id. */
class Contents {
  readonly tables: Record<Field, Table<Leaf>>
  constructor(
    private readonly what: string,
    path: readonly string[],
    base: Partial<Implementation> = {},
  ) {
    const table = (field: Field) => {
      const made = new Table<Leaf>(what, [...path, field])
      for (const item of base[field] ?? []) made.items.set(item.id, item)
      return [field, made] as const
    }
    this.tables = Object.fromEntries(fields.map(table)) as Record<Field, Table<Leaf>>
  }
  apply(part: Leaf | Override<Leaf> | Remove, from: string) {
    if (isRemove(part)) {
      const found = fieldsToRemove(part, this.what, (field) => this.tables[field].items.has(part.id))
      for (const field of found.length ? found : (['passes'] as const))
        this.tables[field].remove(part.id, from)
    } else if (isOverride(part)) this.tables[this.field(part.part)].replace(part.part, from)
    else this.tables[this.field(part)].add(part, from)
  }
  private field(part: Leaf): Field {
    const field = fieldOf(part)
    if (field) return field
    return fail(
      'part',
      [],
      'A feature is made of textures, buffers, passes, modules, slots, cycles, debug views and levers',
      { kind: (part as Marked).kind ?? null },
      'validation',
    )
  }
  implementation(
    id: string,
    needs: readonly Capability[] | undefined,
    route?: Implementation['route'],
  ): Implementation {
    const lists = fields
      .map((field) => [field, [...this.tables[field].items.values()]] as const)
      .filter(([, items]) => items.length)
    return compact({ id, needs, route, ...Object.fromEntries(lists) }) as Implementation
  }
  get edits(): Edit[] {
    return fields.flatMap((field) => this.tables[field].edits)
  }
}
const isImplementation = (part: unknown): part is Implementation =>
  typeof part === 'object' &&
  part !== null &&
  fieldOf(part as FeaturePart) === null &&
  'id' in part &&
  !('kind' in part)

/** Groups the parts of one way to realise a feature with the capabilities it needs. */
export function implementation(
  id: string,
  options: Readonly<{ needs?: readonly Capability[]; route?: Implementation['route'] }>,
  ...parts: readonly Change<Leaf>[]
): Implementation {
  const contents = new Contents(`Implementation ${id}`, [id])
  for (const part of flat(parts)) contents.apply(part, id)
  return freeze(contents.implementation(id, options.needs, options.route))
}

export type FeatureOptions = Readonly<{
  category: string
  description: string
  version?: number
  parameters?: Readonly<Record<string, Parameter>>
  /** Capabilities shared by every implementation, including later extensions. */
  needs?: readonly Capability[]
}>

/** Combines parts into a feature. Parts outside an implementation belong to every
 * implementation, or form the only one when there is no other. */
export function feature(
  id: Id,
  options: FeatureOptions,
  ...parts: readonly Change<FeaturePart>[]
): Feature {
  const items = flat(parts)
  const variants = items.filter(isImplementation)
  const shared = items.filter((part) => !isImplementation(part)) as (Leaf | Override<Leaf> | Remove)[]
  const bases: Implementation[] = variants.length
    ? variants
    : [compact({ id: 'default', needs: options.needs })]
  const seen = new Set<string>()
  const implementations = bases.map((base) => {
    if (seen.has(base.id))
      fail(
        'duplicate',
        [id, 'implementations', base.id],
        `Feature ${id} has two implementations named ${base.id}`,
        { feature: id, implementation: base.id },
        'validation',
      )
    seen.add(base.id)
    const contents = new Contents(`Feature ${id}`, [id, base.id], base)
    for (const part of shared) contents.apply(part, id)
    const needs = [...new Set([...(options.needs ?? []), ...(base.needs ?? [])])]
    return contents.implementation(base.id, needs.length ? needs : undefined, base.route)
  })
  return freeze({
    kind: 'feature',
    id,
    version: options.version ?? 1,
    category: options.category,
    description: options.description,
    parameters: options.parameters ?? {},
    ...(implementations.some((item) => item.needs?.length) && { commonNeeds: options.needs ?? [] }),
    implementations,
  })
}

/** Changes that concern one implementation of a feature. */
export type Within = Readonly<{ kind: 'within'; id: string; changes: readonly Change<Leaf>[] }>
/** Limits changes inside `extend` to the implementation with this id. */
export const within = (id: string, ...changes: readonly Change<Leaf>[]): Within =>
  freeze({ kind: 'within', id, changes })

/** Derives a feature from another one by adding, overriding and removing parts. A change applies
 * to every implementation unless `within` limits it, and a new implementation is preferred to
 * the existing ones. */
export function extend(base: Feature, ...parts: readonly Change<FeaturePart | Within>[]): Feature {
  const from = `extend(${base.id})`
  const variants = new Table<Implementation>(`Feature ${base.id}`, [base.id, 'implementations'])
  const added: Implementation[] = []
  for (const item of base.implementations) variants.items.set(item.id, item)
  const edits: Edit[] = []
  const edit = (id: string, apply: (contents: Contents) => void) => {
    const item = variants.items.get(id)!
    const contents = new Contents(`Feature ${base.id}`, [base.id, id], item)
    apply(contents)
    variants.items.set(id, contents.implementation(id, item.needs, item.route))
    edits.push(...contents.edits)
  }
  const removesVariant = (part: Remove): boolean => {
    const holds = (field: Field) =>
      [...variants.items.values()].some((item) => item[field]?.some((leaf) => leaf.id === part.id))
    if (part.of === 'implementation') return true
    const leaves = fieldsToRemove(part, base.id, holds)
    if (part.of !== undefined || !variants.items.has(part.id)) return false
    if (leaves.length) severalKinds(part, base.id, ['implementation', kindOf[leaves[0]]])
    return true
  }
  for (const part of flat(parts)) {
    const inner = isOverride(part) ? part.part : part
    if ((inner as Marked).kind === 'within') {
      const { id, changes } = inner as Within
      if (!variants.items.has(id)) variants.replace({ id }, from)
      edit(id, (contents) => {
        for (const change of flat(changes)) contents.apply(change, `${from}.${id}`)
      })
    } else if (isImplementation(inner)) {
      if (base.commonNeeds === undefined && base.implementations.some((item) => item.needs?.length))
        fail(
          'definition',
          [base.id, 'commonNeeds'],
          'Re-expand the source to distinguish common and per-implementation capabilities',
          {},
          'validation',
        )
      const next = base.commonNeeds?.length
        ? { ...inner, needs: [...new Set([...base.commonNeeds, ...(inner.needs ?? [])])] }
        : inner
      if (isOverride(part)) variants.replace(next, from)
      else {
        variants.add(next, from)
        added.push(next)
      }
    } else if (isRemove(part) && removesVariant(part)) variants.remove(part.id, from)
    else {
      const change = part as Leaf | Override<Leaf> | Remove
      const id = isRemove(change) ? change.id : isOverride(change) ? change.part.id : null
      // An override or removal may concern a part that only some implementations have.
      const holders = [...variants.items.values()].filter(
        (item) =>
          id === null ||
          fields.some(
            (field) =>
              (!isRemove(change) || change.of === undefined || change.of === kindOf[field]) &&
              item[field]?.some((leaf) => leaf.id === id),
          ),
      )
      for (const item of holders.length ? holders : [...variants.items.values()])
        edit(item.id, (contents) => contents.apply(change, `${from}.${item.id}`))
    }
  }
  const first = new Set(added.map((item) => item.id))
  const all = [...variants.items.values()]
  return freeze({
    ...base,
    ...(!base.commonNeeds &&
      !base.implementations.some((item) => item.needs?.length) &&
      all.some((item) => item.needs?.length) && { commonNeeds: [] }),
    implementations: [
      ...all.filter((item) => first.has(item.id)),
      ...all.filter((item) => !first.has(item.id)),
    ],
    edits: [...(base.edits ?? []), ...variants.edits, ...edits],
  })
}
