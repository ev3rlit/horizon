import { z } from 'zod'
import { walkData, freeze } from '../../../../src/engine/declarations'
import { attempt, EngineFault } from '../../../../src/engine/result'
import { planWorld, reject, worldCommand, type DocumentState, type WorldCommand } from './edit'
import {
  annotate,
  annotation,
  openPackage,
  editSheet,
  savePackage,
  addInSheet,
  type Desk,
} from './package'
import { registryFor } from './registry'
import { tabCommand, changeTabs, allSheets, deckOf, tabInfo } from './canvases'
import { workspaceEditSchema } from './workspace'

const name = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/)
const common = { id: name, requires: z.array(name).max(63).optional() }
const step = z.discriminatedUnion('kind', [
  z.strictObject({ ...common, kind: z.literal('workspace.open'), package: z.unknown() }),
  z.strictObject({ ...common, kind: z.literal('workspace.tab'), action: tabCommand }),
  z.strictObject({
    ...common,
    kind: z.literal('workspace.edit'),
    canvas: tabInfo.shape.id.optional(),
    changes: workspaceEditSchema.shape.changes,
  }),
  z.strictObject({ ...common, kind: z.literal('workspace.note'), note: annotation }),
  z.strictObject({
    ...common,
    kind: z.literal('tool.add'),
    canvas: tabInfo.shape.id.optional(),
    tool: name,
    as: name,
    position: z.tuple([z.number(), z.number()]).optional(),
  }),
  z.strictObject({ ...common, kind: z.literal('game.edit'), change: worldCommand }),
])
const version = z.int().nonnegative()
export const commandSchema = z.strictObject({
  kind: z.literal('everlight.commands'),
  version: z.literal(1),
  id: name,
  base: z.strictObject({ document: z.string().min(1), game: version, layout: version }),
  steps: z.array(step).min(1).max(64),
})
export type Commands = z.output<typeof commandSchema>
export type Permissions = Readonly<{ workspace: boolean; game: boolean }>
export type State = Desk & { game: DocumentState; layoutRevision: number }
type Area = keyof Permissions
export type Difference = { area: Area; path: (string | number)[]; before?: string; after?: string }
export type Review = { id: string; base: Commands['base']; steps: string[]; effects: Difference[] }
export type Plan = { review: Review; desk: Desk; game: DocumentState; command: Commands }
export const baseOf = (source: State) => ({
  document: source.workspace.documents.world,
  game: source.game.revision,
  layout: source.layoutRevision,
})
export function replay(source: Desk): Commands {
  return {
    kind: 'everlight.commands',
    version: 1,
    id: 'recreate-workspace',
    base: { layout: 0, game: 0, document: source.workspace.documents.world },
    steps: [{ id: 'layout', kind: 'workspace.open', package: structuredClone(savePackage(source)) }],
  }
}
export function readCommands(input: unknown) {
  return attempt(
    () => {
      walkData(input, {
        table: (path) =>
          path.length === 7 &&
          path[0] === 'steps' &&
          typeof path[1] === 'number' &&
          path[2] === 'change' &&
          path[3] === 'world' &&
          path[4] === 'simulation' &&
          path[5] === 'game' &&
          path[6] === 'entities',
      })
      const value = commandSchema.parse(structuredClone(input))
      const known = new Set<string>()
      for (const [i, step] of value.steps.entries()) {
        if (known.has(step.id)) reject('commands.duplicate', ['steps', i, 'id'], '명령 ID가 중복됩니다.')
        if (step.requires?.some((id) => !known.has(id)))
          reject('commands.order', ['steps', i, 'requires'], '선행 작업을 먼저 선언하세요.')
        known.add(step.id)
      }
      return value
    },
    'validation',
    'commands.invalid',
  )
}
export function compare(area: Area, from: unknown, to: unknown): Difference[] {
  const effects: Difference[] = []
  function visit(a: unknown, b: unknown, path: (string | number)[]) {
    if (a === b) return
    if (
      a &&
      b &&
      typeof a === 'object' &&
      typeof b === 'object' &&
      Array.isArray(a) === Array.isArray(b)
    ) {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)])
      for (const k of keys) {
        const key = Array.isArray(a) ? Number(k) : k
        visit(
          Object.getOwnPropertyDescriptor(a, k)?.value,
          Object.getOwnPropertyDescriptor(b, k)?.value,
          [...path, key],
        )
      }
    } else {
      effects.push({
        area,
        path,
        ...(a !== undefined && { before: JSON.stringify(a) }),
        ...(b !== undefined && { after: JSON.stringify(b) }),
      })
    }
  }
  visit(from, to, [])
  return effects
}
export function checkBase(actual: Commands['base'], expected: Commands['base']) {
  if (actual.document !== expected.document)
    reject('document.mismatch', ['base', 'document'], '다른 프로젝트에서 만든 명령입니다.')
  for (const key of ['game', 'layout'] as const)
    if (actual[key] !== expected[key])
      reject(
        'revision.conflict',
        ['base', key],
        '명령을 준비한 후 ' +
          (key === 'game' ? '월드' : '배치') +
          '가 바뀌었습니다. 차이를 다시 검토하세요.',
      )
}

// No shell, runtime entry point, callback, or delegated authority is accepted.
// All effects go through the same layout and game operations as direct input.
export function prepare(
  state: State,
  input: unknown,
  authority: Permissions,
  approved?: readonly string[],
) {
  return attempt(
    (): Plan => {
      const data = readCommands(input)
      if (!data.ok) throw new EngineFault(data.error)
      const command = data.value
      checkBase(baseOf(state), command.base)
      const ids = approved ?? command.steps.map((s) => s.id)
      const selected = new Set(ids)
      if (
        !ids.length ||
        selected.size !== ids.length ||
        ids.some((id) => !command.steps.some((s) => s.id === id))
      )
        reject('commands.selection', ['steps'], '승인할 작업을 확인하세요.')
      let desk: Desk = { workspace: state.workspace, notes: state.notes }
      function target(index: number, requested?: string) {
        if (requested) return requested
        const sheets = allSheets(deckOf(desk))
        if (sheets.length > 1)
          reject(
            'canvas.ambiguous',
            ['steps', index, 'canvas'],
            '여러 캔버스가 열려 있습니다. 적용할 캔버스 ID를 지정하세요.',
          )
        return sheets[0].id
      }
      const changes: WorldCommand[] = []
      const steps: string[] = []
      for (const [index, action] of command.steps.entries()) {
        if (!selected.has(action.id)) continue
        const area = action.kind === 'game.edit' ? 'game' : 'workspace'
        if (authority[area] !== true)
          reject(
            'commands.denied',
            ['steps', index],
            (area === 'game' ? '게임' : '배치') + ' 쓰기 권한이 없습니다.',
          )
        if (action.requires?.some((id) => !selected.has(id)))
          reject('commands.dependency', ['steps', index, 'requires'], '필요한 선행 작업도 선택하세요.')
        steps.push(action.id)
        switch (action.kind) {
          case 'workspace.open':
            desk = openPackage(action.package)
            break
          case 'workspace.tab':
            desk = changeTabs(desk, action.action).desk
            break
          case 'workspace.edit':
            desk = editSheet(desk, target(index, action.canvas), action.changes)
            break
          case 'workspace.note':
            desk = { ...desk, notes: annotate(desk, action.note) }
            break
          case 'tool.add': {
            const kind = registryFor(desk.notes).get(action.tool, undefined, ['steps', index, 'tool']).id
            desk = addInSheet(desk, target(index, action.canvas), kind, action.as, action.position)
            break
          }
          case 'game.edit':
            changes.push(action.change)
            break
        }
      }
      let game = state.game
      if (changes.length) {
        const result = planWorld(game, changes)
        if (!result.ok) throw new EngineFault(result.error)
        game = result.value
      }
      const before = { workspace: state.workspace, notes: state.notes }
      const gameEffects = compare('game', state.game.world, game.world)
      for (const change of gameEffects) {
        const [field, group, index] = change.path
        if (field !== 'architecture' || group !== 'features' || typeof index !== 'number') continue
        const id = state.game.world.architecture.features[index]?.id
        if (id && id === game.world.architecture.features[index]?.id) change.path[2] = id
      }
      const effects = [...gameEffects, ...compare('workspace', before, desk)]
      const review = freeze({ id: command.id, base: command.base, steps, effects })
      return { command, review, desk, game }
    },
    'validation',
    'commands.invalid',
  )
}
