import { ticks } from '../chrono/ticks.js'
import type { CompileOptions } from '../composition/algebra.js'
import { keyOf } from '../composition/model.js'
import { advanceReplay } from '../composition/recording.js'
import type { Ref } from '../composition/schema.js'
import { compileGameResult } from '../composition/simulation.js'
import type { SourcePath } from '../result.js'
import { assertion, expressions, invalid, unwrap } from './checks.js'
import type { TestCaseResult, WorldTest } from './schema.js'

export function linkWorld(spec: WorldTest, base: SourcePath, options: CompileOptions) {
  const game = unwrap(compileGameResult(spec.game, options), [...base, 'game'])
  const replay = unwrap(game.replay(spec.recording), [...base, 'recording'])
  const fields = new Map<string, Ref>()
  const compiler = expressions(options, (ref, path) => {
    if (!ref.entity || !game.has(ref)) invalid('test.reference', path)
    fields.set(keyOf(ref), ref)
  })
  const checks = spec.checks.map((item, index) => {
    const path = [...base, 'checks', index]
    return {
      path,
      tick: item.kind === 'at' ? ticks(item.at) : undefined,
      verify: assertion(compiler, item.condition, path),
    }
  })
  return (row: TestCaseResult) => {
    row.seed = replay.ir.seed
    const sim = replay.prepare()
    try {
      const seen = new Set<number>()
      const readers = Array.from(fields, ([key, ref]) => ({ key, read: sim.reader(ref) }))
      for (const { tick, error } of advanceReplay(sim, replay.schedule)) {
        const cursor = sim.replayCursor
        const values = Object.fromEntries(readers.map(({ key, read }) => [key, read()]))
        const frame = { tick, cursor, values }
        row.trace.push(frame)
        if (error) row.failures.push({ code: 'test.unhandled', path: base, tick, cursor, error })
        for (const [i, check] of checks.entries()) {
          if (check.tick !== undefined && check.tick !== tick) continue
          seen.add(i)
          check.verify(row, frame)
        }
      }
      for (const [i, check] of checks.entries()) {
        if (!seen.has(i)) row.failures.push({ code: 'test.missing', path: check.path })
      }
    } finally {
      sim.dispose()
    }
  }
}
