import { ticks } from '../chrono/ticks.js'
import type { CompileOptions } from '../composition/algebra.js'
import type { fixture } from './fixture.js'
import { dimensions } from '../composition/calculation.js'
import { keyOf } from '../composition/model.js'
import { advanceReplay } from '../composition/recording.js'
import type { Ref } from '../composition/schema.js'
import type { GamePlan } from '../composition/simulation.js'
import { asIssue, type EngineIssue, type SourcePath } from '../result.js'
import type { Unit } from '../units/catalog.js'
import { assertion, expressions, invalid } from './checks.js'
import type { Recorder } from './report.js'
import type { TestFrame, WorldTest } from './schema.js'

function checkRejection(code: string, keys: string[], path: SourcePath) {
  return ({ row, fail }: Recorder, frame: TestFrame, error?: EngineIssue) => {
    row.checks++
    const point = { tick: frame.tick!, cursor: frame.cursor!, path }
    if (error?.kind !== 'rejection' || error.code !== code)
      fail({
        ...point,
        code: 'test.rejection',
        expected: code,
        actual: error?.code ?? 'accepted',
        ...(error && { error }),
      })
    for (const target of keys) {
      const expected = frame.before![target],
        actual = frame.values[target]
      if (actual !== expected) fail({ ...point, code: 'test.changed', target, expected, actual })
    }
  }
}

export function bindFields(game: GamePlan, options: CompileOptions) {
  const fields = new Map<string, Ref>()
  const units = new Map<string, Unit>()
  const indexed = new Set<string>()
  function bind(ref: Ref, path: SourcePath) {
    if (!ref.entity || !game.has(ref)) invalid('test.reference', path)
    if (!indexed.has(ref.entity)) {
      for (const field of game.fields(ref.entity)) {
        if ('unit' in field.schema && field.schema.unit) units.set(keyOf(field.ref), field.schema.unit)
      }
      indexed.add(ref.entity)
    }
    const key = keyOf(ref)
    fields.set(key, ref)
    if (fields.size > 128) invalid('test.columns', path)
    return key
  }
  const compiler = expressions(options, bind)
  const types = dimensions((ref) => (ref.kind === 'ref' ? units.get(keyOf(ref)) : undefined))
  return { fields, bind, compiler, types }
}

export function linkWorld(
  spec: WorldTest,
  base: SourcePath,
  options: CompileOptions,
  { game, replay }: ReturnType<typeof fixture>,
) {
  const { fields, bind, compiler, types } = bindFields(game, options)
  const rejections = new Set<number>()
  const counts: ((recorder: Recorder, complete: boolean) => void)[] = []
  const checks = spec.checks
    .map((item, index) => {
      const path = [...base, 'checks', index]
      if (item.kind === 'count') {
        const { event, expected } = item
        const target =
          event.kind === 'effect' ? bind(event.target, [...path, 'event', 'target']) : undefined
        counts.push(({ row, fail }, complete) => {
          if (!complete) return fail({ code: 'test.missing', path, event, expected })
          row.checks++
          let actual = 0
          for (const entry of row.events) {
            if (
              event.kind === 'output'
                ? entry.kind === 'output' && entry.output.name === event.name
                : entry.kind === 'effect' &&
                  entry.effect.kind === event.change &&
                  entry.effect.target === target
            )
              actual++
          }
          if (actual !== expected)
            fail({ code: 'test.mismatch', path, event, expected, actual, ...(target && { target }) })
        })
        return
      }
      if ('input' in item && item.input >= replay.ir.inputs.length)
        invalid('test.input', [...path, 'input'])
      if (item.kind === 'rejection') {
        if (rejections.has(item.input)) invalid('test.duplicate', [...path, 'input'])
        rejections.add(item.input)
        const keys = item.unchanged.map((ref, i) => bind(ref, [...path, 'unchanged', i]))
        return { path, item, verify: checkRejection(item.code, keys, path) }
      }
      const verify = assertion(compiler, item.condition, path)
      types.predicate(item.condition, [...path, 'condition'])
      return { path, item, verify }
    })
    .filter((check) => check !== undefined)
  return (current: Recorder) => {
    const { row, fail, record } = current
    row.seed = replay.ir.seed
    row.columns = [...fields.keys()]
    current.check()
    const sim = replay.prepare(current.observers)
    try {
      const seen = new Set<number>()
      const readers = Array.from(fields, ([key, ref]) => ({ key, read: sim.reader(ref) }))
      let complete = false
      for (const { tick, error, inputs } of advanceReplay(sim, replay.schedule, [...fields.values()])) {
        const cursor = sim.replayCursor
        const settled = sim.nextTick !== tick
        complete = tick === replay.schedule.endTick && settled && error?.kind !== 'invariant'
        const frames = inputs?.length
          ? inputs
          : [
              {
                tick,
                cursor,
                values: Object.fromEntries(readers.map(({ key, read }) => [key, read()])),
              },
            ]
        for (const frame of frames) {
          const last = frame.cursor === cursor
          const problem = last ? error : undefined
          const inputError = problem?.context.source === 'input' && inputs?.length ? problem : undefined
          record(frame, last)
          if (problem && !(inputError && rejections.has(cursor - 1))) {
            const path = inputError
              ? [...base, 'recording', 'inputs', cursor - 1]
              : [...base, 'game', ...problem.path]
            fail({
              code: problem.kind === 'invariant' ? 'test.interrupted' : 'test.unhandled',
              path,
              tick,
              cursor,
              error: problem,
            })
          }
          for (const [i, { item, verify }] of checks.entries()) {
            if (item.kind === 'at' && (ticks(item.at) !== tick || !last || !settled)) continue
            if ('input' in item && (!inputs?.length || item.input !== frame.cursor - 1)) continue
            seen.add(i)
            verify(current, frame, inputError)
          }
        }
      }
      for (const verify of counts) verify(current, complete)
      if (!complete && !row.failures.some((f) => f.code === 'test.interrupted'))
        fail({
          code: 'test.interrupted',
          path: [...base, 'recording'],
          tick: sim.tick,
          cursor: sim.replayCursor,
        })
      for (const [i, { item, path }] of checks.entries()) {
        if (!seen.has(i))
          fail({
            code: 'test.missing',
            path,
            ...(item.kind === 'at' && { tick: ticks(item.at) }),
            ...('input' in item && { cursor: item.input + 1 }),
          })
      }
    } finally {
      try {
        sim.dispose()
      } catch (error) {
        // Keep an exception already in flight (notably cancellation).
        fail({ code: 'test.cleanup', path: [...base, 'game'], error: asIssue(error, 'effect') })
      }
    }
  }
}
