import { focus, type Index, type Panels } from '../../live-world/panels'
import type { DecisionRow } from '../records'

type Target = Pick<DecisionRow, 'key' | 'slot' | 'sessionRef' | 'generation' | 'decision'>
type Mode = 'browse' | 'follow' | 'pinned'
export type Selection = Panels & { modes: [Mode, Mode] }
export const sides = [0, 1] as const

export function ordered<T extends Target>(rows: readonly T[]) {
  return rows
    .filter((r) => r.decision > 0)
    .sort(
      (a, b) =>
        a.generation - b.generation ||
        a.decision - b.decision ||
        a.slot.localeCompare(b.slot) ||
        a.sessionRef.localeCompare(b.sessionRef),
    )
}

export function pair(key: string, live: boolean): Selection {
  const mode = live ? 'follow' : 'browse'
  return { views: [key, key], active: 1, modes: [mode, mode] }
}

export function pin(state: Selection, side: Index): Selection {
  const modes = [...state.modes] as Selection['modes']
  modes[side] = modes[side] === 'pinned' ? 'browse' : 'pinned'
  return { ...state, modes, active: modes[side] === 'pinned' ? (side === 0 ? 1 : 0) : side }
}

function target(state: Selection, side: Index, key: string, mode: Mode): Selection {
  const modes = [...state.modes] as Selection['modes']
  modes[side] = mode
  return { ...focus(state, key, side), modes }
}

export function select(state: Selection, key: string, mode: 'browse' | 'follow' = 'browse'): Selection {
  if (state.modes.every((m) => m === 'pinned')) return state
  if (state.modes.includes('pinned'))
    return target(state, state.modes[0] === 'pinned' ? 1 : 0, key, mode)
  return { ...pair(key, mode === 'follow'), active: state.active }
}

export function journey<T extends Target>(rows: readonly T[], selected: T) {
  return rows.filter((r) => r.sessionRef === selected.sessionRef && r.slot === selected.slot)
}

export function latest(state: Selection, side: Index, rows: readonly Target[]) {
  const now = rows.find((r) => r.key === state.views[side])
  const last = now && journey(rows, now).at(-1)
  return last ? target(state, side, last.key, 'follow') : state
}

export function reconcile(state: Selection, rows: readonly Target[]) {
  let result = state
  for (const i of sides) if (state.modes[i] === 'follow') result = latest(result, i, rows)
  return { ...result, active: state.active }
}
