import { ticks } from '../chrono/ticks.js'
import type { CompileOptions } from '../composition/algebra.js'
import { dimensions } from '../composition/calculation.js'
import { keyOf } from '../composition/model.js'
import { advanceReplay } from '../composition/recording.js'
import type { Ref } from '../composition/schema.js'
import { compileGameResult } from '../composition/simulation.js'
import type { SourcePath } from '../result.js'
import type { Unit } from '../units/catalog.js'
import { assertion, expressions, invalid, unwrap } from './checks.js'
import type { TestCaseResult, WorldTest } from './schema.js'

export function linkWorld(spec: WorldTest, base: SourcePath, options: CompileOptions) {
  const game = unwrap(compileGameResult(spec.game, options), [...base, 'game'])
  const replay = unwrap(game.replay(spec.recording), [...base, 'recording'])
  const fields = new Map<string, Ref>()
  const units = new Map<string, Unit>()
  const indexed = new Set<string>()
  const compiler = expressions(options, (ref, path) => {
    if (!ref.entity || !game.has(ref)) invalid('test.reference', path)
    if (!indexed.has(ref.entity)) {
      for (const field of game.fields(ref.entity)) {
        if ('unit' in field.schema && field.schema.unit) units.set(keyOf(field.ref), field.schema.unit)
      }
      indexed.add(ref.entity)
    }
    fields.set(keyOf(ref), ref)
  })
  const types = dimensions((ref) => (ref.kind === 'ref' ? units.get(keyOf(ref)) : undefined))
  const checks = spec.checks.map((item, index) => {
    const path = [...base, 'checks', index]
    if (item.kind === 'after' && item.input >= replay.ir.inputs.length)
      invalid('test.input', [...path, 'input'])
    const verify = assertion(compiler, item.condition, path)
    types.predicate(item.condition, [...path, 'condition'])
    return {
      path,
      item,
      verify,
    }
  })
  if (fields.size > 128) invalid('test.columns', [...base, 'checks'])
  return (row: TestCaseResult) => {
    row.seed = replay.ir.seed
    const sim = replay.prepare()
    try {
      const seen = new Set<number>()
      const readers = Array.from(fields, ([key, ref]) => ({ key, read: sim.reader(ref) }))
      for (const { tick, error, inputs } of advanceReplay(sim, replay.schedule, [...fields.values()])) {
        const cursor = sim.replayCursor
        const frames = inputs?.length
          ? inputs
          : [
              {
                tick,
                cursor,
                values: Object.fromEntries(readers.map(({ key, read }) => [key, read()])),
              },
            ]
        if (error) row.failures.push({ code: 'test.unhandled', path: base, tick, cursor, error })
        for (const frame of frames) {
          row.trace.push(frame)
          for (const [i, { item, verify }] of checks.entries()) {
            if (
              item.kind === 'at' &&
              (ticks(item.at) !== tick || frame.cursor !== cursor || sim.nextTick === tick)
            )
              continue
            if (item.kind === 'after' && (!inputs?.length || item.input !== frame.cursor - 1)) continue
            seen.add(i)
            verify(row, frame)
          }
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
