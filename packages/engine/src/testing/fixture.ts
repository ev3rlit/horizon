import type { CompileOptions } from '../composition/algebra.js'
import { keyOf } from '../composition/model.js'
import { compileGameResult, type GamePlan } from '../composition/game-compiler.js'
import { compileContextsResult } from '../context/index.js'
import { asIssue, EngineFault, type SourcePath } from '../result.js'
import { invalid, unwrap } from './checks.js'
import type { TestContext, WorldTest } from './schema.js'

// Project numeric context values once, at initialization. The replay factory
// then owns only an immutable game plan. No scope or observer survives linking.
function project(game: GamePlan, spec: TestContext, path: SourcePath) {
  const plan = unwrap(compileContextsResult(spec.program), [...path, 'program'])
  const local = plan.create()
  try {
    const scope = local.open({ id: 'world', kind: 'world', values: spec.values ?? {} })
    const keys = new Set([...plan.ir.inputs, ...(plan.ir.derived ?? [])].map((input) => input.id))
    const changes = spec.bindings.map(({ key, target }, i) => {
      const at = [...path, 'bindings', i]
      if (!keys.has(key)) invalid('test.reference', [...at, 'key'])
      const cell = scope.inspect(key)
      if (cell.definition.type !== 'number' || typeof cell.value !== 'number')
        invalid('test.type', [...at, 'key'])
      const field = game.fields(target.entity).find((item) => keyOf(item.ref) === keyOf(target))
      if (!field) invalid('test.reference', [...at, 'target'])
      if (cell.definition.unit !== ('unit' in field.schema ? field.schema.unit : undefined))
        invalid('test.unit', [...at, 'target'])
      return { target, value: cell.value }
    })
    return game.withInitial(changes)
  } catch (error) {
    const reason = asIssue(error)
    const [root, ...rest] = reason.path
    if (root === 'world') throw new EngineFault({ ...reason, path: [...path, ...rest] })
    if (root === 'changes') throw new EngineFault({ ...reason, path: [...path, 'bindings', ...rest] })
    throw error
  } finally {
    local.dispose()
  }
}

export function fixture(spec: WorldTest, base: SourcePath, options: CompileOptions) {
  const original = unwrap(compileGameResult(spec.game, options), [...base, 'game'])
  const game = spec.context ? project(original, spec.context, [...base, 'context']) : original
  const replay = unwrap(game.replay(spec.recording), [...base, 'recording'])
  return { game, replay }
}
