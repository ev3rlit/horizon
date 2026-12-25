import { z } from 'zod'
import { freeze, walkData } from '../declarations.js'
import { contextSchema, scopeSchema, type ContextProgram } from '../context/index.js'
import { contextKey } from '../context/schema.js'
import { id, qualifiedId } from '../identifier.js'
import { errorCode, errorSchema } from '../result.js'
import { effectChangeSchema } from '../composition/events.js'
import { trialTraceSchema } from '../trials/schema.js'
import type { Part } from '../composition/dsl.js'
import { recordingSchema, type Recording } from '../composition/recording.js'
import {
  declarationSchema,
  operationSchema,
  worldRefSchema,
  type Declaration,
  type Operation,
  type WorldRef,
} from '../declaration/schema.js'
import {
  conditionSchema,
  expressionSchema,
  gameSchema,
  referenceSchema,
  scalar,
  timeUnit,
  type Condition,
  type Expression,
  type Seconds,
  type Game,
  type Ref,
} from '../composition/schema.js'

const everyFrame = z.strictObject({ kind: z.literal('invariant'), condition: conditionSchema })
const instant = z.strictObject({ kind: z.literal('at'), at: timeUnit, condition: conditionSchema })
const inputCheck = z.strictObject({
  kind: z.literal('after'),
  input: z.int().nonnegative(),
  condition: conditionSchema,
})
const rejection = z.strictObject({
  kind: z.literal('rejection'),
  input: z.int().nonnegative(),
  code: errorCode,
  unchanged: z.array(referenceSchema).min(1).max(128),
})
const selector = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('effect'),
    change: effectChangeSchema.shape.kind,
    target: referenceSchema.required({ entity: true }),
  }),
  z.strictObject({ kind: z.literal('output'), name: id }),
])
const count = z.strictObject({
  kind: z.literal('count'),
  event: selector,
  expected: z.int().nonnegative(),
})
const check = z.discriminatedUnion('kind', [everyFrame, instant, inputCheck, rejection, count])
const gameDefinition: z.ZodType<Game> = gameSchema
const program: z.ZodType<ContextProgram> = contextSchema
const testContext = z.strictObject({
  program,
  values: scopeSchema.shape.values,
  bindings: z
    .array(
      z.strictObject({
        key: contextKey,
        target: referenceSchema.required({ entity: true }),
      }),
    )
    .min(1)
    .max(128),
})
export type TestContext = z.infer<typeof testContext>
const world = z.strictObject({
  kind: z.literal('world'),
  id,
  game: gameDefinition,
  context: testContext.optional(),
  recording: recordingSchema,
  checks: z.array(check).min(1).max(256),
})
const final = z.strictObject({ kind: z.literal('expect'), condition: conditionSchema })
const intermediate = z.strictObject({ kind: z.literal('stage'), stage: id, condition: conditionSchema })
const calculationCheck = z.discriminatedUnion('kind', [final, intermediate])
const inputs = z.record(id, scalar)
const calculation = z.strictObject({
  kind: z.literal('calculation'),
  id,
  rows: z.array(z.strictObject({ id, inputs })).min(1).max(2048),
  stages: z
    .array(z.strictObject({ id, value: expressionSchema }))
    .min(1)
    .max(256),
  checks: z.array(calculationCheck).min(1).max(256),
})
// A test owns a fresh session. The observation target is an authored ID,
// never a capability borrowed from an existing host.
const project: z.ZodType<Declaration> = declarationSchema
const setup = z.strictObject({ project, target: worldRefSchema.omit({ generation: true }) })
const runtime = z.strictObject({
  kind: z.literal('runtime.test'),
  id,
  given: setup,
  when: operationSchema,
  checks: z.array(final).min(1).max(256),
})
export const testSuiteSchema = z.strictObject({
  version: z.literal(1),
  kind: z.literal('tests'),
  tests: z
    .array(z.discriminatedUnion('kind', [world, calculation, runtime]))
    .min(1)
    .max(2048),
})
export type WorldTest = z.infer<typeof world>
export type CalculationTest = z.infer<typeof calculation>
export type RuntimeTest = z.infer<typeof runtime>
export type TestDefinition = WorldTest | CalculationTest | RuntimeTest
export type TestSuite = z.infer<typeof testSuiteSchema>
export type TestCheck = z.infer<typeof check>

export const stage = (id: string, value: Expression) => ({ id, value })
export const expect = (condition: Condition): z.infer<typeof final> => ({ kind: 'expect', condition })
export function given(project: Declaration, target: WorldRef): RuntimeTest['given'] {
  walkData([project, target])
  return freeze(setup.parse({ project, target }))
}
export function when(operation: Operation): Operation {
  walkData(operation)
  return freeze(operationSchema.parse(operation))
}
export function define(
  id: string,
  given: RuntimeTest['given'],
  when: Operation,
  ...checks: Part<RuntimeTest['checks'][number]>[]
): RuntimeTest {
  walkData([given, when, checks])
  return freeze(runtime.parse({ kind: 'runtime.test', id, given, when, checks: checks.flat() }))
}
export const expectStage = (stage: string, condition: Condition): z.infer<typeof intermediate> => ({
  kind: 'stage',
  stage,
  condition,
})
export function calculationTest(
  id: string,
  rows: readonly CalculationTest['rows'][number][],
  stages: readonly CalculationTest['stages'][number][],
  ...checks: Part<CalculationTest['checks'][number]>[]
): CalculationTest {
  const data = { kind: 'calculation', id, rows, stages, checks: checks.flat() }
  walkData(data)
  return freeze(calculation.parse(data))
}
export const invariant = (condition: Condition): z.infer<typeof everyFrame> => ({
  kind: 'invariant',
  condition,
})
export const expectAt = (at: Seconds, condition: Condition): z.infer<typeof instant> => ({
  kind: 'at',
  at,
  condition,
})
/** Index in the original recording, starting at zero. */
export const expectAfter = (input: number, condition: Condition): z.infer<typeof inputCheck> => ({
  kind: 'after',
  input,
  condition,
})
export const expectRejection = (
  input: number,
  code: string,
  ...unchanged: Part<Ref>[]
): z.infer<typeof rejection> => ({
  kind: 'rejection',
  input,
  code,
  unchanged: unchanged.flat(),
})
export const expectCount = (
  event: z.infer<typeof selector>,
  expected: number,
): z.infer<typeof count> => ({
  kind: 'count',
  event,
  expected,
})
export function worldTest(
  id: string,
  game: Game,
  recording: Recording,
  ...checks: Part<TestCheck>[]
): WorldTest {
  const data = { kind: 'world', id, game, recording, checks: checks.flat() }
  walkData(data)
  return freeze(world.parse(data))
}
export function withContext(spec: WorldTest, context: TestContext): WorldTest {
  walkData(spec)
  walkData(context)
  return freeze(world.parse({ ...spec, context }))
}
export function readTests(source: unknown): TestSuite {
  walkData(source)
  return freeze(testSuiteSchema.parse(source))
}
export function suite(...parts: Part<TestDefinition | TestSuite>[]): TestSuite {
  const tests = parts.flat().flatMap((item) => (item.kind === 'tests' ? item.tests : [item]))
  return readTests({ kind: 'tests', version: 1, tests })
}

const index = z.int().nonnegative()
const path = z.array(z.union([index, z.string()]))
const value = z.union([z.number(), z.boolean(), z.string()])
const point = { tick: index.optional(), cursor: index.optional() }
const frame = z.strictObject({
  ...point,
  stage: id.optional(),
  before: z.record(qualifiedId(0), z.number()).optional(),
  values: z.record(qualifiedId(0), z.number()),
})
// Keep a convenient shared view for readers, but publish distinct required
// fields in JSON Schema so a partial frame cannot impersonate another kind.
const recordedFrame: z.ZodType<z.infer<typeof frame>> = z.union([
  frame.omit({ stage: true }).required({ tick: true, cursor: true }),
  frame.pick({ stage: true, values: true }).required(),
])
const failure = z.strictObject({
  ...point,
  code: errorCode,
  path,
  stage: id.optional(),
  stagePath: path.optional(),
  condition: conditionSchema.optional(),
  event: selector.optional(),
  target: qualifiedId(0).optional(),
  expected: value.optional(),
  actual: value.optional(),
  error: errorSchema.optional(),
})
const row = z.strictObject({
  id,
  rowId: id.optional(),
  inputs: inputs.optional(),
  status: z.enum(['passed', 'failed', 'cancelled']),
  seed: z.uint32().optional(),
  columns: z.array(qualifiedId(1)).max(128).optional(),
  checks: index,
  frames: index,
  trace: z.array(recordedFrame),
  eventCount: index,
  events: trialTraceSchema.shape.events,
  failures: z.array(failure),
})
const recordedCase: z.ZodType<z.infer<typeof row>> = z.union([
  row.omit({ inputs: true, rowId: true }).required({ seed: true, columns: true }),
  row.omit({ seed: true, columns: true }).required({ inputs: true, rowId: true }),
])

function intactTrace(item: z.infer<typeof row>) {
  const { columns } = item
  if (!columns)
    return (
      !item.events.length &&
      item.trace.every(
        (frame) =>
          frame.stage !== undefined &&
          Object.keys(frame.values).length === 1 &&
          Object.hasOwn(frame.values, frame.stage),
      )
    )
  if (new Set(columns).size !== columns.length) return false
  const complete = (values: Record<string, number>) =>
    Object.keys(values).length === columns.length && columns.every((key) => Object.hasOwn(values, key))
  let tick = 0,
    cursor = 0
  for (const frame of item.trace) {
    if (
      frame.tick === undefined ||
      frame.cursor === undefined ||
      frame.tick < tick ||
      !complete(frame.values)
    )
      return false
    if (frame.before) {
      if (!complete(frame.before)) return false
      cursor++
    }
    if (frame.cursor !== cursor) return false
    tick = frame.tick
  }
  return true
}

export const testReportSchema = z
  .strictObject({
    kind: z.literal('testReport'),
    version: z.literal(1),
    total: z.int().positive(),
    passed: z.boolean(),
    cases: z.array(recordedCase).min(1),
  })
  .superRefine((report, ctx) => {
    if (
      report.total !== report.cases.length ||
      report.passed !== report.cases.every((item) => item.status === 'passed')
    )
      ctx.addIssue({ code: 'custom', path: ['cases'], message: 'Inconsistent test summary' })
    for (const [i, item] of report.cases.entries()) {
      const pass = item.status === 'passed'
      if (
        item.frames !== item.trace.length ||
        !intactTrace(item) ||
        item.eventCount !== item.events.length ||
        item.events.some(
          (event, j) => event.frame >= item.frames || (j > 0 && event.frame < item.events[j - 1].frame),
        ) ||
        pass !== (item.failures.length === 0) ||
        (pass && (!item.frames || !item.checks))
      )
        ctx.addIssue({ code: 'custom', path: ['cases', i], message: 'Incomplete test result' })
    }
  })
export type TestFrame = z.infer<typeof frame>
export type TestFailure = z.infer<typeof failure>
export type TestCaseResult = z.infer<typeof row>
export type TestReport = z.infer<typeof testReportSchema>
