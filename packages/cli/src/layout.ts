import { z } from 'zod'
import { identifier, name, reject, text } from './protocol.js'
import { featureId } from './world.js'

const target = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('feature'), id: featureId }),
  z.strictObject({ kind: z.literal('selection'), scope: name }),
])
const tool = z.discriminatedUnion('kind', [
  z.strictObject({ id: name, kind: z.literal('viewport'), document: name, selectionScope: name }),
  z.strictObject({ id: name, kind: z.literal('inspector'), document: name, target }),
])
const position = z.tuple([z.number(), z.number()])
const size = z.tuple([z.number().positive(), z.number().positive()])
type Pair = [number, number]
type Tile = { position: Pair; size: Pair; content: Layout }
export type Layout =
  | { ref: string }
  | { kind: 'canvas'; children: Tile[] }
  | { kind: 'tabs'; active: number; children: Layout[] }
  | { kind: 'split'; axis: 'horizontal' | 'vertical'; ratio: number; children: [Layout, Layout] }

const layout: z.ZodType<Layout> = z.lazy(() =>
  z.union([
    z.strictObject({ ref: name }),
    z.strictObject({
      kind: z.literal('canvas'),
      children: z.array(z.strictObject({ position, size, content: layout })).max(256),
    }),
    z.strictObject({
      kind: z.literal('tabs'),
      active: z.int().nonnegative(),
      children: z.array(layout).min(1).max(256),
    }),
    z.strictObject({
      kind: z.literal('split'),
      axis: z.enum(['horizontal', 'vertical']),
      ratio: z.number().gt(0).lt(1),
      children: z.tuple([layout, layout]),
    }),
  ]),
)
// An empty canvas is a sheet in its own right. A missing tile inside another
// canvas, a split pane or a docked tab cannot be represented with a blank.
function hasBlank(node: Layout): boolean {
  if ('ref' in node) return false
  if (node.kind === 'canvas')
    return !node.children.length || node.children.some((tile) => hasBlank(tile.content))
  return node.children.some(hasBlank)
}
export function layoutVersion(node: Layout): 1 | 2 {
  return hasBlank(node) ? 2 : 1
}
function sheetLayout(node: Layout) {
  return ('kind' in node && node.kind === 'canvas' && !node.children.length) || !hasBlank(node)
}
function groups(node: Layout): boolean {
  if ('ref' in node || node.kind === 'canvas') return false
  return node.kind === 'tabs' ? node.children.every(sheetLayout) : node.children.every(groups)
}

const composition = { objects: z.array(tool).max(256), layout }
export const workspaceSchema = z
  .strictObject({
    version: z.union([z.literal(1), z.literal(2)]),
    id: name,
    documents: z.record(name, text),
    ...composition,
  })
  .refine(
    ({ version, layout, objects }) =>
      version === 1 ? objects.length > 0 && !hasBlank(layout) : sheetLayout(layout) || groups(layout),
    { message: '빈 캔버스는 Workspace v2의 시트 루트에서만 사용할 수 있습니다.', path: ['layout'] },
  )
export type Workspace = z.output<typeof workspaceSchema>
export type Tool = z.output<typeof tool>
export const side = z.enum(['left', 'right', 'top', 'bottom', 'tab'])
export const ratio = z.number().gt(0).lt(1)
const change = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('add'), tool, position, size }),
  z.strictObject({ kind: z.literal('dock'), id: name, to: name, side, ratio: ratio.optional() }),
  z.strictObject({ kind: z.literal('float'), id: name, position, size }),
  z.strictObject({ kind: z.literal('activate'), id: name }),
  z.strictObject({ kind: z.literal('place'), id: name, position }),
  z.strictObject({ kind: z.literal('resize'), id: name, size }),
  z.strictObject({ kind: z.literal('duplicate'), id: name, as: name }),
  z.strictObject({ kind: z.literal('target'), id: name, target }),
  z.strictObject({ kind: z.literal('close'), id: name }),
  z.strictObject({ kind: z.literal('layout'), layout }),
  z.strictObject({ kind: z.literal('replace'), ...composition }),
])
const batch = z.array(change).min(1).max(64)
export const workspaceEditSchema = z.strictObject({
  kind: z.literal('workspace-edit'),
  version: z.literal(1),
  workspace: text,
  expectedRevision: identifier.optional(),
  changes: batch,
})
export type WorkspaceEdit = z.output<typeof workspaceEditSchema>
export type WorkspaceChange = z.output<typeof change>

// Bound untrusted recursive containers before the schema traverses them.
// A cyclic TypeScript value cannot be serialized to a workspace document.
function bound(value: unknown) {
  if (!value || typeof value !== 'object' || !('layout' in value)) return
  const seen = new Set<object>()
  function visit(node: unknown, depth: number) {
    if (!node || typeof node !== 'object') return
    if (seen.has(node) || depth > 24 || seen.size >= 1024)
      reject('workspace.tree', ['layout'], '레이아웃의 순환 참조, 깊이와 크기를 확인하세요.')
    seen.add(node)
    if ('children' in node && Array.isArray(node.children)) {
      if (node.children.length > 256)
        reject('workspace.tree', ['layout'], '컨테이너 자식 수가 너무 많습니다.')
      for (const child of node.children)
        visit(
          child && typeof child === 'object' && 'content' in child ? child.content : child,
          depth + 1,
        )
    }
  }
  visit(value.layout, 0)
}

export function defineWorkspace(input: unknown): Workspace {
  bound(input)
  const doc = workspaceSchema.parse(input)
  const ids = new Set<string>(),
    scopes = new Set<string>()
  for (const [i, object] of doc.objects.entries()) {
    if (ids.has(object.id))
      reject('workspace.duplicate', ['objects', i, 'id'], '도구 ID가 중복됩니다.', { id: object.id })
    if (!Object.hasOwn(doc.documents, object.document))
      reject('workspace.document', ['objects', i, 'document'], '없는 문서 참조입니다.', {
        document: object.document,
      })
    if (object.kind === 'viewport') scopes.add(object.document + '/' + object.selectionScope)
    ids.add(object.id)
  }
  for (const [i, object] of doc.objects.entries()) {
    if (
      object.kind === 'inspector' &&
      object.target.kind === 'selection' &&
      !scopes.has(object.document + '/' + object.target.scope)
    )
      reject(
        'workspace.scope',
        ['objects', i, 'target', 'scope'],
        '같은 문서에서 이 선택 범위를 제공하는 뷰포트가 없습니다.',
        { scope: object.target.scope },
      )
  }
  const placed = new Set<string>()
  function visit(node: Layout, path: (string | number)[]) {
    if ('ref' in node) {
      if (!ids.has(node.ref))
        reject('workspace.reference', [...path, 'ref'], '없는 도구 참조입니다.', { id: node.ref })
      if (placed.has(node.ref))
        reject('workspace.placement', [...path, 'ref'], '한 도구를 두 번 배치할 수 없습니다.', {
          id: node.ref,
        })
      placed.add(node.ref)
      return
    }
    if (node.kind === 'tabs' && node.active >= node.children.length)
      reject('workspace.tab', [...path, 'active'], '활성 탭이 범위를 벗어났습니다.')
    if (node.kind === 'canvas')
      node.children.forEach((tile, i) => visit(tile.content, [...path, 'children', i, 'content']))
    else node.children.forEach((child, i) => visit(child, [...path, 'children', i]))
  }
  visit(doc.layout, ['layout'])
  for (const id of ids)
    if (!placed.has(id))
      reject('workspace.unplaced', ['layout'], '배치하지 않은 도구가 있습니다.', { id })
  return doc
}
function boundBatch(value: unknown) {
  if (Array.isArray(value) && value.length <= 64) value.forEach(bound)
}
export function defineWorkspaceEdit(input: unknown): WorkspaceEdit {
  if (input && typeof input === 'object' && 'changes' in input) boundBatch(input.changes)
  return workspaceEditSchema.parse(input)
}

type ChangePlacement = Extract<WorkspaceChange, { kind: 'close' | 'duplicate' | 'place' | 'resize' }>
function place(root: Layout, action: ChangePlacement): Layout {
  let touched = false
  function visit(node: Layout, sheets = false): Layout | undefined {
    if ('ref' in node) {
      if (node.ref !== action.id) return node
      if (action.kind === 'duplicate') {
        touched = true
        return { kind: 'tabs', active: 1, children: [node, { ref: action.as }] }
      }
      if (action.kind === 'close') {
        touched = true
        return undefined
      }
      return node
    }
    if (node.kind === 'canvas') {
      const children: Tile[] = []
      for (const tile of node.children) {
        if (
          'ref' in tile.content &&
          tile.content.ref === action.id &&
          (action.kind === 'place' || action.kind === 'resize')
        ) {
          touched = true
          children.push(
            action.kind === 'place'
              ? { ...tile, position: action.position }
              : { ...tile, size: action.size },
          )
        } else {
          const content = visit(tile.content)
          if (content) children.push({ ...tile, content })
        }
      }
      return children.length || !node.children.length ? { ...node, children } : undefined
    }
    if (node.kind === 'split') {
      const a = visit(node.children[0], sheets),
        b = visit(node.children[1], sheets)
      return a && b ? { ...node, children: [a, b] } : (a ?? b)
    }
    const children: Layout[] = []
    let active = node.active
    for (const [i, item] of node.children.entries()) {
      const child = visit(item)
      if (child) children.push(child)
      else if (sheets) children.push({ kind: 'canvas', children: [] })
      else if (i < node.active) active--
    }
    if (!children.length) return undefined
    if (children.length === 1 && node.children.length > 1) return children[0]
    return { ...node, active: Math.min(active, children.length - 1), children }
  }
  // A blank makes the outer tab groups explicit, even without editor notes.
  // Only their immediate children are sheets. Nested dock tabs still collapse.
  const next = visit(root, hasBlank(root))
  if (!touched)
    reject('workspace.canvas', ['layout'], '도구가 캔버스의 직접 자식이어야 합니다.', { id: action.id })
  return next ?? { kind: 'canvas', children: [] }
}

type Dock = Extract<WorkspaceChange, { kind: 'dock' }>
function attach(root: Layout, target: string, dock?: Dock): Layout {
  const visit = (node: Layout): { layout: Layout; found: boolean } => {
    if ('ref' in node) {
      if (node.ref !== target) return { layout: node, found: false }
      if (!dock) return { layout: node, found: true }
      const added = { ref: dock.id }
      if (dock.side === 'tab')
        return { layout: { kind: 'tabs', active: 1, children: [node, added] }, found: true }
      const layout: Layout = {
        kind: 'split',
        axis: dock.side === 'top' || dock.side === 'bottom' ? 'vertical' : 'horizontal',
        ratio: dock.ratio ?? 0.5,
        children: dock.side === 'left' || dock.side === 'top' ? [added, node] : [node, added],
      }
      return { layout, found: true }
    }
    // The workspace is a detached, validated copy. Only change the path to
    // the target and select each tab containing it.
    for (let i = 0; i < node.children.length; i++) {
      const child = visit(node.kind === 'canvas' ? node.children[i].content : node.children[i])
      if (!child.found) continue
      if (node.kind === 'canvas') node.children[i].content = child.layout
      else node.children[i] = child.layout
      if (node.kind === 'tabs') node.active = i
      return { layout: node, found: true }
    }
    return { layout: node, found: false }
  }
  const result = visit(root)
  if (!result.found) reject('workspace.dock', ['layout'], '배치할 기준 도구가 없습니다.', { target })
  return result.layout
}
function append(root: Layout, id: string, position: Pair, size: Pair) {
  if (!('kind' in root) || root.kind !== 'canvas')
    reject('workspace.canvas', ['layout'], '루트 캔버스에 도구를 추가할 수 있습니다.')
  root.children.push({ position, size, content: { ref: id } })
}

/** Revalidate each algebraic step. All intermediates are detached, and only
 * the resulting composition may be committed by a host. */
export function changeWorkspace(source: unknown, changes: readonly WorkspaceChange[]): Workspace {
  let next = defineWorkspace(source)
  boundBatch(changes)
  for (const [i, action] of batch.parse(changes).entries()) {
    if (action.kind === 'replace') next = { ...next, layout: action.layout, objects: action.objects }
    else if (action.kind === 'layout') next = { ...next, layout: action.layout }
    else if (action.kind === 'add') {
      next.objects.push(action.tool)
      append(next.layout, action.tool.id, action.position, action.size)
    } else {
      const current = next.objects.find((item) => item.id === action.id)
      if (!current)
        reject('workspace.tool', ['changes', i, 'id'], '지정한 도구가 없습니다.', { id: action.id })
      if (action.kind === 'dock') {
        if (action.id === action.to || !next.objects.some((t) => t.id === action.to))
          reject('workspace.dock', ['changes', i, 'to'], '서로 다른 두 도구가 필요합니다.')
        if (action.side === 'tab' && action.ratio !== undefined)
          reject('workspace.ratio', ['changes', i, 'ratio'], '분할 비율은 탭에 사용할 수 없습니다.')
        const remaining = place(next.layout, { kind: 'close', id: action.id })
        next.layout = attach(remaining, action.to, action)
      } else if (action.kind === 'activate') next.layout = attach(next.layout, action.id)
      else if (action.kind === 'float') {
        next.layout = place(next.layout, { kind: 'close', id: action.id })
        append(next.layout, action.id, action.position, action.size)
      } else if (action.kind === 'target') {
        if (current.kind !== 'inspector')
          reject('workspace.target', ['changes', i, 'id'], '인스펙터만 대상을 지정할 수 있습니다.')
        current.target = action.target
      } else {
        next.layout = place(next.layout, action)
        if (action.kind === 'duplicate') next.objects.push({ ...current, id: action.as })
        if (action.kind === 'close') next.objects = next.objects.filter((item) => item.id !== action.id)
      }
    }
    // Use the oldest lossless representation for every completed edit.
    next.version = layoutVersion(next.layout)
    next = defineWorkspace(next)
  }
  return next
}
