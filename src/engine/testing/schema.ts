import { z } from 'zod'
import { freeze, walkData } from '../declarations.js'
import { id, qualifiedId } from '../identifier.js'
import { errorCode, errorSchema } from '../result.js'
import type { Part } from '../composition/dsl.js'
import { recordingSchema, type Recording } from '../composition/recording.js'
import {
  conditionSchema,
  gameSchema,
  timeUnit,
  type Condition,
  type Seconds,
  type Game,
} from '../composition/schema.js'

const everyFrame = z.strictObject({ kind: z.literal('invariant'), condition: conditionSchema })
const instant = z.strictObject({ kind: z.literal('at'), at: timeUnit, condition: conditionSchema })
const check = z.discriminatedUnion('kind', [everyFrame, instant])
const world = z.strictObject({
  kind: z.literal('world'),
  id,
  game: gameSchema,
  recording: recordingSchema,
  checks: z.array(check).min(1).max(256),
})
export const testSuiteSchema = z.strictObject({
  version: z.literal(1),
  kind: z.literal('tests'),
  tests: z.array(world).min(1).max(2048),
})
export type WorldTest = z.infer<typeof world>
export type TestSuite = z.infer<typeof testSuiteSchema>
export type TestCheck = z.infer<typeof check>

export const invariant = (condition: Condition): z.infer<typeof everyFrame> => ({
  kind: 'invariant',
  condition,
})
export const expectAt = (at: Seconds, condition: Condition): z.infer<typeof instant> => ({
  kind: 'at',
  at,
  condition,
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
export function readTests(source: unknown): TestSuite {
  walkData(source)
  return freeze(testSuiteSchema.parse(source))
}
export function suite(...parts: Part<WorldTest | TestSuite>[]): TestSuite {
  const tests = parts.flat().flatMap((item) => (item.kind === 'tests' ? item.tests : [item]))
  return readTests({ kind: 'tests', version: 1, tests })
}

const index = z.int().nonnegative()
const path = z.array(z.union([index, z.string()]))
const value = z.union([z.number(), z.boolean(), z.string()])
const point = { tick: index.optional(), cursor: index.optional() }
const frame = z.strictObject({ ...point, values: z.record(qualifiedId(0), z.number()) })
const failure = z.strictObject({
  ...point,
  code: errorCode,
  path,
  condition: conditionSchema.optional(),
  target: qualifiedId(0).optional(),
  expected: value.optional(),
  actual: value.optional(),
  error: errorSchema.optional(),
})
const row = z.strictObject({
  id,
  status: z.enum(['passed', 'failed', 'cancelled']),
  seed: z.uint32().optional(),
  checks: index,
  trace: z.array(frame),
  failures: z.array(failure),
})
export const testReportSchema = z.strictObject({
  kind: z.literal('testReport'),
  version: z.literal(1),
  passed: z.boolean(),
  cases: z.array(row).min(1),
})
export type TestFrame = z.infer<typeof frame>
export type TestFailure = z.infer<typeof failure>
export type TestCaseResult = z.infer<typeof row>
export type TestReport = z.infer<typeof testReportSchema>
