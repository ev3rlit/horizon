import { rememberLayout } from './layout-history'
import { sameData } from '../../../engine/src/declarations'
import type { Direction } from './history'
import { withPublished } from '../panels/library'
import type { ProjectTools } from '../panels/project'
import type { Values } from '../panels/definition'
import { newId, registryFor } from './registry'
import {
  addInSheet,
  editSheet,
  emptyNotes,
  openPackage,
  savePackage,
  validateNotes,
  type Desk,
} from './package'
import { defineWorkspace, type Canvas, type Pair, type WorkspaceChange } from './workspace'

export type Placement = {
  id: string
  kind: string
  version?: number
  position: Pair
  size?: Pair
  properties?: Values
}

// A single project canvas needs the editor's workspace and annotations, but
// no world, simulation clock or GPU scene. Use the same v2 file as the full host.
export function projectDesk(id: string, tools: ProjectTools, placements: Placement[]): Desk {
  const instances = placements.map(({ id, kind, version, properties }) => ({
    id,
    kind,
    version: tools.get(kind, version).definition.version,
    ...(properties && { properties }),
  }))
  const workspace = defineWorkspace({
    id,
    version: 1,
    documents: { world: id },
    objects: instances.map(({ id }) => ({
      id,
      kind: 'inspector',
      document: 'world',
      target: { kind: 'feature', id: 'unselected' },
    })),
    layout: {
      kind: 'canvas',
      children: placements.map(({ id, position, size, kind, version }) => ({
        position,
        size: size ?? tools.get(kind, version).definition.size,
        content: { ref: id },
      })),
    },
  })
  return {
    workspace,
    notes: validateNotes(workspace, {
      ...emptyNotes(),
      definitions: tools.definitions,
      tools: instances,
    }),
  }
}
export function checkProjectDesk(tools: ProjectTools, project: string, desk: Desk) {
  const { workspace } = desk
  // The embedded project host keeps its existing one-or-more-tools contract.
  if (
    !workspace.objects.length ||
    workspace.id !== project ||
    !('kind' in workspace.layout) ||
    workspace.layout.kind !== 'canvas'
  )
    throw Error('프로젝트 캔버스를 확인하세요.')
  const notes = validateNotes(workspace, withPublished(desk.notes, tools))
  const registry = registryFor(notes)
  if (notes.tools.length !== workspace.objects.length) throw Error('도구 정의가 누락되었습니다.')
  for (const t of notes.tools)
    if (!tools.resolve(registry.get(t.kind, t.version)))
      throw Error('등록되지 않은 프로젝트 도구입니다. ' + t.kind)
  return { workspace, notes }
}
export function restoreProjectDesk(tools: ProjectTools, project: string, input: unknown) {
  return checkProjectDesk(tools, project, openPackage(input))
}

export class ProjectWorkspace {
  private past: Desk[] = []
  private future: Desk[] = []
  private listeners = new Set<() => void>()
  private desk: Desk
  constructor(
    readonly tools: ProjectTools,
    readonly initial: Desk,
    restored?: Desk,
  ) {
    this.desk = checkProjectDesk(tools, initial.workspace.id, restored ?? initial)
  }
  read = () => this.desk
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  exportLayout() {
    return savePackage(this.desk)
  }
  get canvas() {
    return this.desk.workspace.layout as Canvas
  }
  can(direction: Direction) {
    return !!(direction === 'undo' ? this.past : this.future).length
  }
  travel(direction: Direction) {
    const prior = (direction === 'undo' ? this.past : this.future).at(-1)
    if (prior) this.commit(prior, direction)
  }
  private commit(value: Desk, direction?: Direction) {
    const next = checkProjectDesk(this.tools, this.initial.workspace.id, value)
    if (sameData(this.desk, next)) return
    rememberLayout(this.desk, this.past, this.future, direction)
    this.desk = next
    this.listeners.forEach((fn) => fn())
  }
  reset() {
    this.commit(this.initial)
  }
  configure(id: string, properties: Values) {
    const { notes, workspace } = this.desk
    this.commit({
      workspace,
      notes: { ...notes, tools: notes.tools.map((t) => (t.id === id ? { ...t, properties } : t)) },
    })
  }
  layout(changes: readonly WorkspaceChange[]) {
    this.commit(editSheet(this.desk, 'canvas-1', changes))
  }
  add(kind: string, position: Pair, version?: number) {
    const id = newId(this.desk.workspace, kind)
    this.commit(addInSheet(this.desk, 'canvas-1', kind, id, position, version))
    return id
  }
  duplicate(id: string, position: Pair, size: Pair) {
    const as = newId(this.desk.workspace, this.desk.notes.tools.find((t) => t.id === id)!.kind)
    this.layout([
      { kind: 'duplicate', id, as },
      { kind: 'float', id: as, position, size },
    ])
    return as
  }
}
