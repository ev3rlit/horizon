import { z } from 'zod'
import { attempt, EngineFault } from '../../../../src/engine/result'
import { sameData, checkTree } from '../../../../src/engine/declarations'
import { defineWorld } from '../../../../src/engine/world'
import { refs } from './workspace'
import { catalog, registered } from './registry'
import { allSheets, deckOf, composeDesk, type Deck, type Sheet } from './canvases'
import { openPackage, savePackage, validateNotes, type Desk } from './package'
import { reject } from './edit'
import { baseOf, type State, type Commands, type Permissions } from './commands'

export const sharedWorkspace: Permissions = { workspace: true, game: false }
export const allDocuments: Permissions = { workspace: true, game: true }
const pair = z.strictObject({ before: z.unknown(), after: z.unknown() })
const changeSet = z
  .strictObject({
    kind: z.literal('everlight.exchange'),
    version: z.literal(1),
    document: z.string().min(1).max(4096),
    workspace: pair.optional(),
    game: pair.optional(),
  })
  .refine((value) => !!(value.game || value.workspace))
export type Exchange = z.output<typeof changeSet>
export type Answers = Record<string, 'local' | 'incoming'>
type Alternatives = { before: string; local: string; incoming: string }
export type Conflict = Alternatives & { key: string; path: string[]; summary?: Alternatives }

export function capture(source: State) {
  return {
    document: source.workspace.documents.world,
    desk: structuredClone(savePackage(source)),
    world: structuredClone(source.game.world),
  }
}
export function exchange(
  base: ReturnType<typeof capture>,
  current: State,
  selected: Permissions,
): Exchange {
  if (!selected.workspace && !selected.game)
    reject('exchange.empty', ['scope'], '공유할 항목을 선택하세요.')
  if (current.workspace.documents.world !== base.document)
    reject('document.mismatch', ['document'], '공유 기준이 다른 프로젝트입니다.')
  return structuredClone({
    kind: 'everlight.exchange',
    version: 1,
    document: base.document,
    ...(selected.workspace && { workspace: { before: base.desk, after: savePackage(current) } }),
    ...(selected.game && { game: { before: base.world, after: current.game.world } }),
  })
}
export function receive(input: unknown) {
  return attempt(
    () => {
      checkTree(input)
      const parsed = changeSet.parse(input)
      const normalize = (source: unknown) => {
        const desk = openPackage(source)
        if (desk.workspace.documents.world !== parsed.document)
          reject('document.mismatch', ['workspace', 'documents'], '공유 문서가 다릅니다.')
        return savePackage(desk)
      }
      if (parsed.workspace)
        parsed.workspace = {
          before: normalize(parsed.workspace.before),
          after: normalize(parsed.workspace.after),
        }
      if (parsed.game)
        parsed.game = { before: defineWorld(parsed.game.before), after: defineWorld(parsed.game.after) }
      return parsed
    },
    'validation',
    'exchange.invalid',
  )
}

const display = (value: unknown) => (value === undefined ? '없음' : JSON.stringify(value))
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const named = (items: unknown[]): items is Array<{ id: string }> =>
  items.every((t): t is { id: string } => record(t) && typeof t.id === 'string') &&
  new Set(items.map((t) => t.id)).size === items.length

// Three-way merge by feature identity. A tuple, effects list, camera track,
// or layout with simultaneous structural edits remains an explicit conflict.
function resolve(answers: Answers, conflicts: Conflict[]) {
  function merge(
    before: unknown,
    local: unknown,
    incoming: unknown,
    path: string[],
    atomic = false,
    summarize?: () => Alternatives,
  ): unknown {
    if (sameData(before, local)) return incoming
    if (sameData(before, incoming) || sameData(local, incoming)) return local
    if (
      !atomic &&
      !(path[0] === 'workspace' && path.at(-1) === 'layout') &&
      record(before) &&
      record(local) &&
      record(incoming)
    ) {
      const keys = new Set([...Object.keys(before), ...Object.keys(local), ...Object.keys(incoming)])
      return Object.fromEntries(
        [...keys].flatMap((key) => {
          const get = (object: Record<string, unknown>) =>
            Object.hasOwn(object, key) ? object[key] : undefined
          const value = merge(get(before), get(local), get(incoming), [...path, key])
          return value === undefined ? [] : [[key, value]]
        }),
      )
    }
    if (
      !atomic &&
      Array.isArray(before) &&
      Array.isArray(local) &&
      Array.isArray(incoming) &&
      named(before) &&
      named(local) &&
      named(incoming)
    ) {
      const indexed = (items: { id: string }[]) => new Map(items.map((item) => [item.id, item]))
      const b = indexed(before),
        l = indexed(local),
        r = indexed(incoming)
      const ids = new Set([...b.keys(), ...l.keys(), ...r.keys()])
      const values = new Map(
        [...ids].map((id) => [id, merge(b.get(id), l.get(id), r.get(id), [...path, id])]),
      )
      const common = (map: Map<string, unknown>) =>
        [...map.keys()].filter((id) => b.has(id) && l.has(id) && r.has(id))
      const order = merge(common(b), common(l), common(r), [...path, '$order']) as string[]
      // Respect inserts and removals on either branch. Preserve the order of
      // existing IDs; concurrent appends use local order then incoming order.
      const primary = sameData([...b.keys()], [...l.keys()]) ? r : l
      const shared = new Set(order)
      let index = 0
      const ranked = [...new Set([...primary.keys(), ...l.keys(), ...r.keys()])].map((id) =>
        shared.has(id) ? order[index++] : id,
      )
      return ranked.flatMap((id) => (values.get(id) === undefined ? [] : [values.get(id)]))
    }
    const key = JSON.stringify(path)
    conflicts.push({
      key,
      path,
      before: display(before),
      local: display(local),
      incoming: display(incoming),
      ...(summarize && { summary: summarize() }),
    })
    return answers[key] === 'incoming' ? incoming : local
  }
  return merge
}

type Merge = ReturnType<typeof resolve>
type GroupShape =
  | { kind: 'tabs'; active: number; children: string[] }
  | { kind: 'split'; axis: 'horizontal' | 'vertical'; ratio: number; children: [GroupShape, GroupShape] }
function shape(tree: Deck): GroupShape {
  return tree.kind === 'tabs'
    ? { ...tree, children: tree.children.map((t) => t.id) }
    : { ...tree, children: [shape(tree.children[0]), shape(tree.children[1])] }
}
function project(desk: Desk) {
  const tree = deckOf(desk)
  const pages = new Map(
    allSheets(tree).map((t) => {
      const ids = new Set(refs(t.layout))
      return [
        t.id,
        {
          title: t.title,
          contents: {
            layout: t.layout,
            objects: desk.workspace.objects.filter((o) => ids.has(o.id)),
            tools: desk.notes.tools.filter((o) => ids.has(o.id)),
          },
          spots: desk.notes.bookmarks.filter((b) => (b.canvas ?? 'canvas-1') === t.id),
        },
      ]
    }),
  )
  return { order: shape(tree), pages, ids: [...pages.keys()].sort() }
}
type Inventory = { objects: Desk['workspace']['objects']; tools: Desk['notes']['tools'] }
function describeTools(base: Inventory, current: Inventory) {
  const names = ({ tools, objects }: Inventory) =>
    new Map(
      objects.map((o) => {
        const kind = tools.find((t) => t.id === o.id)?.kind ?? o.kind
        return [o.id, catalog[registered(kind)].title + ' (' + o.id + ')']
      }),
    )
  const old = names(base),
    now = names(current)
  const added = [...now].filter(([id]) => !old.has(id)).map(([, tool]) => '+ ' + tool)
  const removed = [...old].filter(([id]) => !now.has(id)).map(([, tool]) => '− ' + tool)
  return ['도구 ' + now.size + '개', ...added, ...removed].join('\n')
}
function describeDesk(desk: Desk) {
  return allSheets(deckOf(desk))
    .map((t) => t.title + ' · ' + refs(t.layout).join(', '))
    .join('\n')
}
function ordered<T>(items: T[], local: T[], incoming: T[], key: (item: T) => string) {
  const rank = new Map([...new Set([...local, ...incoming].map(key))].map((id, i) => [id, i]))
  return items.sort((a, b) => rank.get(key(a))! - rank.get(key(b))!)
}

// The editor stores titles in traversal order alongside the CLI layout.
// Match by page ID first, then encode the chosen tree in traversal order.
// Keep ownership, placement and tool roles together on competing insertions.
function mergeDesk(
  before: Desk,
  local: Desk,
  incoming: Desk,
  merge: Merge,
  conflicts: Conflict[],
): Desk {
  if (sameData(local, before)) return incoming
  if (sameData(incoming, before) || sameData(incoming, local)) return local
  const whole = () =>
    merge(before, local, incoming, ['workspace', 'composition'], true, () => ({
      before: describeDesk(before),
      local: describeDesk(local),
      incoming: describeDesk(incoming),
    })) as Desk
  const [a, b, c] = [before, local, incoming].map(project)
  if (!sameData(a.ids, b.ids) || !sameData(a.ids, c.ids)) return whole()
  const start = conflicts.length
  const candidate = attempt(
    () => {
      const tree = merge(a.order, b.order, c.order, ['workspace', 'groups'], true) as GroupShape
      const sheets = new Map<string, Sheet>()
      const objects: Desk['workspace']['objects'] = [],
        tools: Desk['notes']['tools'] = [],
        spots: Desk['notes']['bookmarks'] = []
      for (const id of a.ids) {
        const [x, y, z] = [a, b, c].map((item) => item.pages.get(id)!)
        const path = ['workspace', 'tabs', id]
        const title = merge(x.title, y.title, z.title, [...path, 'title']) as string
        const membership = (item: typeof x) => item.contents.objects.map((t) => t.id).sort()
        const uniform = sameData(membership(x), membership(y)) && sameData(membership(x), membership(z))
        const content = merge(
          x.contents,
          y.contents,
          z.contents,
          [...path, 'contents'],
          !uniform,
          () => ({
            before: describeTools(x.contents, x.contents),
            local: describeTools(x.contents, y.contents),
            incoming: describeTools(x.contents, z.contents),
          }),
        ) as typeof x.contents
        sheets.set(id, { id, title, layout: content.layout })
        objects.push(...content.objects)
        tools.push(...content.tools)
        spots.push(...(merge(x.spots, y.spots, z.spots, [...path, 'bookmarks']) as typeof x.spots))
      }
      const restore = (n: GroupShape): Deck =>
        n.kind === 'tabs'
          ? { ...n, children: n.children.map((id) => sheets.get(id)!) }
          : { ...n, children: [restore(n.children[0]), restore(n.children[1])] }
      const links = merge(before.notes.links, local.notes.links, incoming.notes.links, [
        'workspace',
        'links',
      ]) as Desk['notes']['links']
      const docID = merge(before.workspace.id, local.workspace.id, incoming.workspace.id, [
        'workspace',
        'id',
      ]) as string
      const props = merge(
        before.workspace.documents,
        local.workspace.documents,
        incoming.workspace.documents,
        ['workspace', 'documents'],
      ) as Desk['workspace']['documents']
      const desk = composeDesk(
        { ...local.workspace, id: docID, documents: props },
        restore(tree),
        ordered(objects, local.workspace.objects, incoming.workspace.objects, (t) => t.id),
        {
          tools: ordered(tools, local.notes.tools, incoming.notes.tools, (t) => t.id),
          bookmarks: ordered(
            spots,
            local.notes.bookmarks,
            incoming.notes.bookmarks,
            (t) => (t.canvas ?? 'canvas-1') + '/' + t.name,
          ),
          links,
        },
      )
      return { workspace: desk.workspace, notes: validateNotes(desk.workspace, desk.notes) }
    },
    'validation',
    'exchange.composition',
  )
  if (candidate.ok) return candidate.value
  // Two valid branches can independently allocate the same tool ID or
  // remove a referenced provider. Never offer an invalid hybrid for review.
  conflicts.length = start
  return whole()
}

export function mergeExchange(state: State, input: unknown, include: Permissions, answers: Answers) {
  return attempt(
    (): { conflicts: Conflict[]; proposal?: Commands } => {
      const result = receive(input)
      if (!result.ok) throw new EngineFault(result.error)
      const change = result.value
      if (change.document !== state.workspace.documents.world)
        reject('document.mismatch', ['document'], '다른 월드의 변경입니다.')
      const conflicts: Conflict[] = []
      const merge = resolve(answers, conflicts)
      let desk: Desk | undefined, game: unknown
      if (include.workspace && change.workspace) {
        const current = { workspace: state.workspace, notes: state.notes }
        desk = mergeDesk(
          openPackage(change.workspace.before),
          current,
          openPackage(change.workspace.after),
          merge,
          conflicts,
        )
      }
      if (include.game && change.game)
        game = merge(change.game.before, state.game.world, change.game.after, ['game'])
      if (!game && !desk) reject('exchange.empty', ['scope'], '받을 항목을 선택하세요.')
      if (conflicts.some((c) => answers[c.key] !== 'local' && answers[c.key] !== 'incoming'))
        return { conflicts }
      const steps: Commands['steps'] = []
      if (desk) {
        const verified = openPackage({
          kind: 'everlight.editor',
          version: 1,
          workspace: desk.workspace,
          notes: desk.notes,
        })
        steps.push({ kind: 'workspace.open', id: 'shared-layout', package: savePackage(verified) })
      }
      if (game)
        steps.push({
          kind: 'game.edit',
          id: 'shared-world',
          change: {
            kind: 'replace',
            document: state.game.id,
            revision: state.game.revision,
            world: defineWorld(game),
          },
        })
      return {
        conflicts,
        proposal: {
          kind: 'everlight.commands',
          version: 1,
          id: 'shared-changes',
          base: baseOf(state),
          steps,
        },
      }
    },
    'validation',
    'exchange.invalid',
  )
}
