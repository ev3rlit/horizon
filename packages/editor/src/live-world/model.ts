import { type WorldCommand, type WorldFrame, type WorldHandle } from '../../../../src/engine/worlds'
import * as runtime from '../../../../src/engine/declaration'
import {
  roles,
  cast,
  equipmentControls,
  matchesRole,
} from '../../../../examples/multi-world-runtime/cast'

export type Row = WorldFrame['worlds'][number]
export type Index = 0 | 1
export type Panels = { views: [string, string]; active: Index }
export const address = (handle: WorldHandle) => handle.id + '@' + handle.generation
export const findWorld = (frame: WorldFrame, id: string) =>
  frame.worlds.find((row) => address(row.handle) === id)
export const hz = (frame: WorldFrame, world: Row) =>
  world.clock?.hz ?? frame.catalog.definitions.find((def) => def.id === world.definition)?.clock.hz
export function initialPanels(frame: WorldFrame): Panels {
  const ids = frame.worlds.map((w) => address(w.handle))
  return { views: [ids[0] ?? '', ids[1] ?? ''], active: 0 }
}
// Clicking a registry entry already on screen focuses that viewport. An
// explicit viewport selector may also pin the same world to both cameras.
export function focus(panels: Panels, id: string, slot?: Index): Panels {
  if (slot === undefined) {
    const index = panels.views.indexOf(id)
    if (index === 0 || index === 1) return { ...panels, active: index }
  }
  const active = slot ?? panels.active
  const views: Panels['views'] = [...panels.views]
  views[active] = id
  return { views, active }
}
export const statuses = {
  ready: '준비',
  running: '진행 중',
  paused: '일시정지',
  stopped: '종료',
  failed: '오류',
}
export const titles: Record<string, string> = {
  battle: '전투',
  preview: '장비 미리보기',
  menu: '장비 선택',
}
export { helmets } from '../../../../examples/multi-world-runtime/cast'

// Only the three example roles share the game UI's equipment workflow.
// Manually created instances and isolated branches accept raw test inputs.
export function equipment(frame: WorldFrame, selected: Row) {
  const assigned = (row: Row) => row.mode === 'live' && matchesRole(row.definition, row.handle.id)
  if (selected.definition === 'battle' || !assigned(selected)) return
  const roles = frame.worlds.filter(assigned)
  const role = (definition: string) => roles.find((row) => row.definition === definition)
  const bound = (h: WorldHandle) => roles.some((row) => address(row.handle) === address(h))
  return equipmentControls(role('battle'), role('preview'), role('menu'), (id) =>
    frame.connections.some((edge) => edge.route === id && bound(edge.from) && bound(edge.to)),
  )
}
export type Control = 'start' | 'resume' | 'pause' | 'step' | 'stop' | 'reset' | 'dispose'
export function available(row: Row | undefined, op: Control, manual = false) {
  if (!row) return false
  const { status, mode } = row
  switch (op) {
    case 'start':
      return status === 'ready'
    case 'resume':
      return mode === 'live' && status === 'paused'
    case 'pause':
      return status === 'running'
    case 'step':
      return status === 'paused' || (manual && status === 'running')
    case 'stop':
      return status === 'running' || status === 'paused'
    case 'reset':
      return mode === 'live'
    case 'dispose':
      return true
  }
}

// Only used when there is no live host. In linked mode even transport
// failures leave the editor disconnected, never running a second copy.
export function standalone(project: unknown) {
  const declared =
    typeof project === 'object' && project !== null && 'kind' in project && project.kind === 'runtime'
  const plan = runtime.compile(declared ? project : runtime.from(project, roles))
  const session = runtime.run(plan)
  const live = runtime.host(session)
  const manager = runtime.manage(session)
  const refresh = declared ? undefined : cast(live, runtime.core(plan).ir.routes).refresh
  return {
    frame: manager.frame,
    // Direct authoring and the canvas inspect the same session. Viewport
    // selection, pan and zoom never become declaration fields.
    request: (input: unknown) => runtime.dispatch(session, input),
    advance: (seconds: number) => runtime.execute(session, runtime.advance(seconds)),
    dispatch(command: WorldCommand) {
      const result = manager.dispatch(command, 'editor')
      if (
        result.ok &&
        (command.op !== 'runtime' || command.request.verb === 'execute') &&
        ['create', 'restore', 'reset', 'dispose', 'fork', 'connect', 'disconnect', 'runtime'].includes(
          command.op,
        )
      )
        refresh?.(command.op, (target, value) => {
          manager.dispatch({ op: 'post', event: 'sync', target, value })
        })
      return result
    },
    close: () => runtime.close(session),
  }
}
