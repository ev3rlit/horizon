import { z } from 'zod'
import { checkTree, freeze, sameData, treeViolation } from '../declarations.js'
import { EngineFault, issue, schemaIssue, type ErrorContext, type SourcePath } from '../result.js'

type Data = null | boolean | number | string | readonly Data[] | { readonly [key: string]: Data }
type Parameters = Readonly<Record<string, Data>>
export type AlgorithmRule = Readonly<{
  op: 'algorithm'
  id: string
  version: number
  params: Parameters
}>
export type WidthRule =
  | Readonly<{ op: 'serial' | 'parallel' | 'available' | 'adaptive' } | { op: 'fixed'; count: number }>
  | AlgorithmRule
type PlacementRule = Readonly<{ op: 'balance' | 'roundRobin' }>
type GoalRule = Readonly<{ op: 'throughput' | 'lowLatency' }>
type Constraint = Readonly<{ op: 'reserve' | 'limit'; count: number } | { op: 'scale'; factor: number }>
/** One portable instruction. Limits accumulate while the other axes select one strategy per scope. */
export type Rule = WidthRule | PlacementRule | GoalRule | Constraint
export type Part = Rule | readonly Rule[]
/** A portable, ordered policy for a single scope. Functions remain in the host. */
export type Policy = Readonly<{ kind: 'execution.policy'; version: 1; rules: readonly Rule[] }>
type Axis = 'width' | 'placement' | 'goal'
export type PlanScope = Readonly<{ key: object; policy?: Policy }>

const algorithmId = z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/)
const version = z.int().positive()
const ruleSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal(['serial', 'parallel', 'available', 'adaptive']) }),
  z.strictObject({ op: z.literal(['balance', 'roundRobin']) }),
  z.strictObject({ op: z.literal(['throughput', 'lowLatency']) }),
  z.strictObject({ op: z.literal(['reserve', 'limit']), count: z.int().nonnegative() }),
  z.strictObject({ op: z.literal('fixed'), count: z.int().min(1).max(16) }),
  z.strictObject({ op: z.literal('scale'), factor: z.number().min(0).max(1) }),
  z.strictObject({
    op: z.literal('algorithm'),
    id: algorithmId,
    version,
    params: z.record(z.string(), z.json()),
  }),
])
/** Version 1 wire shape. Scope conflict checks are performed after structural validation. */
export const policySchema: z.ZodType<Policy, Policy> = z.strictObject({
  kind: z.literal('execution.policy'),
  version: z.literal(1),
  rules: z.array(ruleSchema),
})

export function rejectPolicy(code: string, path: SourcePath, context: ErrorContext = {}): never {
  throw new EngineFault(
    issue('policy.' + code, { kind: 'rejection', phase: 'validation', path, context }),
  )
}

function check(input: unknown, path: SourcePath) {
  try {
    checkTree(input)
  } catch (error) {
    rejectPolicy('invalid', [...path, ...(treeViolation(error)?.path ?? [])])
  }
}

function firstPath(error: z.ZodError, prefix: SourcePath = []) {
  const { path } = schemaIssue(error, prefix)
  const first = error.issues[0]
  return first.code === 'unrecognized_keys' && first.keys.length ? [...path, first.keys[0]] : path
}

function axis(rule: Rule): Axis | undefined {
  switch (rule.op) {
    case 'reserve':
    case 'limit':
    case 'scale':
      return
    case 'lowLatency':
    case 'throughput':
      return 'goal'
    case 'balance':
    case 'roundRobin':
      return 'placement'
    default:
      return 'width'
  }
}

// Only policy numbers canonicalize -0. Keep sign-sensitive game data out of this codec.
function canonical<T>(parsed: T): T {
  return freeze(
    JSON.parse(
      JSON.stringify(parsed, (_, value: unknown) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return value
        return Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, Reflect.get(value, k)]),
        )
      }),
    ),
  )
}

export function normalizePolicy(input: unknown, path: SourcePath = ['policy']): Policy {
  check(input, path)
  const result = policySchema.safeParse(input)
  if (!result.success) rejectPolicy('invalid', firstPath(result.error, path))
  const seen = new Map<Axis, SourcePath>()
  for (const [index, rule] of result.data.rules.entries()) {
    const key = axis(rule)
    if (!key) continue
    const current = [...path, 'rules', index],
      first = seen.get(key)
    if (first) rejectPolicy('conflict', current, { axis: key, first, second: current })
    seen.set(key, current)
  }
  return canonical(result.data)
}

/** Flatten ordered rule fragments without introducing a new scope. */
export function compose(...parts: Part[]): readonly Rule[] {
  check(parts, ['parts'])
  return normalizePolicy({ kind: 'execution.policy', version: 1, rules: parts.flat() }).rules
}
/** Attach an ordered list of CPU rules to one scope. */
export function policy(...parts: Part[]): Policy {
  return Object.freeze({ kind: 'execution.policy', version: 1, rules: compose(...parts) })
}

function leaf<T extends Rule>(rule: T): T {
  check(rule, [])
  const valid = ruleSchema.safeParse(rule)
  if (!valid.success) rejectPolicy('invalid', firstPath(valid.error))
  return canonical(rule)
}

/** Keep at least count logical CPUs outside this budget. */
export const reserve = (count: number) => leaf({ op: 'reserve', count } as const)
/** Apply a ceiling to this scope and all its descendants. */
export const limit = (count: number) => leaf({ op: 'limit', count } as const)
/** Scale the inherited ceiling, rounding down. */
export const scale = (factor: number) => leaf({ op: 'scale', factor } as const)
/** Require exactly count workers, including one for explicit offloading. */
export const fixed = (count: number) => leaf({ op: 'fixed', count } as const)
/** Run locally without claiming a worker. */
export const serial = () => Object.freeze({ op: 'serial' } as const)
/** Require two or more workers or report a capacity error. */
export const parallel = () => Object.freeze({ op: 'parallel' } as const)
/** Use all available parallelism, with local fallback. */
export const available = () => Object.freeze({ op: 'available' } as const)
/** Learn width from completed sessions with a comparable workload. */
export const adaptive = () => Object.freeze({ op: 'adaptive' } as const)
/** Assign groups to worker ordinals in input order. */
export const roundRobin = () => Object.freeze({ op: 'roundRobin' } as const)
/** Place heavier groups on the least loaded worker first. */
export const balance = () => Object.freeze({ op: 'balance' } as const)
/** Compare the cost per completed round, including session setup and release. */
export const throughput = () => Object.freeze({ op: 'throughput' } as const)
/** Compare the 95th percentile of request-to-publication latency. */
export const lowLatency = () => Object.freeze({ op: 'lowLatency' } as const)
/** Reference a versioned algorithm registered on the host. Only its data travels with the policy. */
export const algorithm = (id: string, version: number, params: Parameters): AlgorithmRule =>
  leaf({ op: 'algorithm', id, version, params })

const defaults = policy(reserve(1), adaptive(), balance(), throughput())
export type Resolution = {
  width: WidthRule
  placement: PlacementRule
  goal: GoalRule
  origin: Record<Axis, SourcePath>
  constraints: { level: number; rule: Constraint; path: SourcePath }[]
}

export function resolvePolicy(
  project: Policy | undefined,
  plans: readonly PlanScope[],
  request?: Policy,
): Resolution {
  const result: Resolution = {
    width: adaptive(),
    placement: balance(),
    goal: throughput(),
    origin: { width: [], goal: [], placement: [] },
    constraints: [],
  }
  const scopes = [defaults, project, ...plans.map((p) => p.policy), request]
  for (const [level, scope] of scopes.entries()) {
    if (!scope) continue
    const base =
      level === 0
        ? ['engine']
        : level === 1
          ? ['project', 'executionPolicy']
          : level === scopes.length - 1
            ? ['request', 'policy']
            : ['plans', level - 2, 'policy']
    for (const [index, rule] of scope.rules.entries()) {
      const path = [...base, 'rules', index]
      switch (rule.op) {
        case 'reserve':
        case 'limit':
        case 'scale':
          result.constraints.push({ level, rule, path })
          break
        case 'roundRobin':
        case 'balance':
          result.placement = rule
          result.origin.placement = path
          break
        case 'throughput':
        case 'lowLatency':
          result.goal = rule
          result.origin.goal = path
          break
        default:
          result.width = rule
          result.origin.width = path
      }
    }
  }
  return freeze(result)
}

export type Facts = Readonly<{ available: number; groups: number; units: number }>
const brand = Symbol('CPU algorithm')
/** A host capability. A declaration can only reference its public id and version. */
export type AlgorithmBinding = Readonly<{ [brand]: 'algorithm' }>
type Entry = {
  id: string
  version: number
  validate(params: Parameters): void
  choose(facts: Facts, params: Parameters): number
}
const entries = new WeakMap<AlgorithmBinding, Entry>()
export function isAlgorithm(input: unknown): input is AlgorithmBinding {
  return entries.has(input as AlgorithmBinding)
}
function context(id: string, version: number) {
  return { role: 'width', id, version }
}

/** Register a synchronous width function with a strict parameter schema. */
export function register<P extends Parameters>(
  id: string,
  versionNumber: number,
  parameters: z.ZodType<P>,
  choose: (facts: Facts, params: Readonly<P>) => number,
): AlgorithmBinding {
  if (
    !algorithmId.safeParse(id).success ||
    !version.safeParse(versionNumber).success ||
    typeof choose !== 'function'
  )
    rejectPolicy('registration', ['algorithm'])
  const details = context(id, versionNumber)
  if (!(parameters instanceof z.ZodObject) || !(parameters.def.catchall instanceof z.ZodNever))
    rejectPolicy('registration', ['algorithm', 'parameters'], details)
  const parse = parameters.safeParse.bind(parameters)
  const token: AlgorithmBinding = Object.freeze({ [brand]: 'algorithm' })
  entries.set(token, {
    id,
    version: versionNumber,
    validate(params) {
      const path = ['algorithm', 'params']
      try {
        const result = parse(params)
        if (!result.success) rejectPolicy('parameters', firstPath(result.error, path), details)
        checkTree(result.data)
        if (!sameData(params, result.data)) rejectPolicy('parameters', path, details)
      } catch (error) {
        if (error instanceof EngineFault && error.data.code === 'policy.parameters') throw error
        rejectPolicy('parameters', path, details)
      }
    },
    choose: (facts, params) => choose(facts, params as P),
  })
  return token
}

export function makeRegistry(bindings: readonly AlgorithmBinding[]) {
  const table = new Map<string, Entry>()
  for (const [i, binding] of bindings.entries()) {
    const entry = entries.get(binding)
    if (!entry) rejectPolicy('registration', ['bindings', i])
    const key = entry.id + '@' + entry.version
    if (table.has(key)) rejectPolicy('registration', ['bindings', i], context(entry.id, entry.version))
    table.set(key, entry)
  }
  const find = (rule: AlgorithmRule) =>
    table.get(rule.id + '@' + rule.version) ??
    rejectPolicy('registration', ['algorithm'], context(rule.id, rule.version))
  return {
    validate(rule: AlgorithmRule) {
      find(rule).validate(rule.params)
    },
    choose(rule: AlgorithmRule, facts: Facts) {
      const entry = find(rule)
      const details = context(rule.id, rule.version)
      try {
        const output: unknown = entry.choose(freeze({ ...facts }), freeze(structuredClone(rule.params)))
        if (
          typeof output === 'number' &&
          Number.isSafeInteger(output) &&
          output >= 0 &&
          output <= facts.available
        )
          return output === 0 ? 0 : output
        if (output instanceof Promise) void output.catch(() => {})
      } catch (error) {
        if (error instanceof EngineFault && error.data.code === 'policy.reentrant') throw error
      }
      rejectPolicy('decision', ['algorithm'], details)
    },
  }
}
