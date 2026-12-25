/**
 * Decide what a character does with conditions and commands, and find routes through a navigation
 * graph.
 * @module
 */
import { checkTree, freeze } from '../declarations.js'
import {
  attempt,
  EngineFault,
  asIssue,
  issue,
  causedBy,
  err,
  ok,
  type EngineIssue,
  type Result,
  type SourcePath,
} from '../result.js'
import type { DomainPlan, GamePort, Receipt } from '../domains/index.js'
import { invalidArgument } from '../domains/parameters.js'
import type { EventValue } from '../composition/schema.js'
import type { ObservationPort } from '../composition/observation.js'
import { behaviorSchema, type DecisionNode } from './schema.js'
import { linkNavigation, type Route } from './navigation.js'
export * from './schema.js'
export { compileNavigation, compileNavigationResult, type Route } from './navigation.js'
export type RouteCheck = Readonly<
  | { path: SourcePath; route: Route; error?: never }
  | { path: SourcePath; error: EngineIssue; route?: never }
>

export type Check = Readonly<{ path: SourcePath; matched: boolean }>
export type Attempt = Readonly<{
  path: SourcePath
  command: string
  value?: EventValue
  error?: EngineIssue
}>
export type Decision = Readonly<{
  entity: string
  receipt: Receipt
  attempts: readonly Attempt[]
  checks: readonly Check[]
  routes: readonly RouteCheck[]
}>
type AgentPort = GamePort & ObservationPort
type Context = {
  port: AgentPort
  at?: number
  act: (id: string, value?: EventValue) => Result<Receipt>
  checks: Check[]
  routes: RouteCheck[]
  attempts: Attempt[]
}
type Outcome = Result<Receipt> | undefined
type Choose = (context: Context) => Outcome

function located(error: EngineIssue, path: SourcePath) {
  return { ...error, path: [...path, ...error.path] }
}
function invalid(code: string, path: SourcePath, subject: string): never {
  throw new EngineFault(issue(code, { phase: 'compile', path, context: { subject } }))
}

export function compileBehavior(source: unknown, domain: DomainPlan) {
  checkTree(source)
  const ir = freeze(behaviorSchema.parse(source))
  const { entity } = ir
  if (!domain.game.ir.entities.some((row) => row.id === entity))
    invalid('behavior.entity', ['entity'], entity)
  const known = new Map(domain.ir.commands.map((command) => [command.id, command]))
  const reads = new Set<string>(),
    commands = new Set<string>()
  function perform(ctx: Context, id: string, path: SourcePath, value?: EventValue) {
    const result = ctx.act(id, value)
    ctx.attempts.push({
      command: id,
      path,
      ...(value !== undefined && { value }),
      ...(!result.ok && { error: result.error }),
    })
    return result
  }
  function link(node: DecisionNode, path: SourcePath): Choose {
    switch (node.kind) {
      case 'perform': {
        const id = node.command
        const command = known.get(id)
        if (!command) invalid('behavior.command', [...path, 'command'], id)
        const bad = invalidArgument(command.input, node.value)
        if (bad) invalid('behavior.argument', [...path, 'value', ...bad], id)
        commands.add(id)
        return (ctx) => perform(ctx, id, path, node.value)
      }
      case 'navigate': {
        const plan = linkNavigation(node, domain, entity, path)
        for (const key of plan.reads) reads.add(key)
        for (const id of plan.commands) commands.add(id)
        return (ctx) => {
          const result = plan.find(ctx.port, ctx.at)
          if (!result.ok) {
            ctx.routes.push({ path, error: result.error })
            return result
          }
          const route = result.value
          ctx.routes.push({ path, route })
          if (!route.commands.length) return undefined
          return perform(ctx, route.commands[0], [...path, 'map', 'passages', route.passages[0]])
        }
      }
      case 'selector': {
        const choices = node.choices.map((child, i) => link(child, [...path, 'choices', i]))
        return (ctx) => {
          for (const choice of choices) {
            const selected = choice(ctx)
            if (selected !== undefined) return selected
          }
          return undefined
        }
      }
      case 'consider': {
        const target = [...path, 'condition']
        const condition = domain.game.predicate(entity, node.condition)
        if (!condition.ok) throw new EngineFault(located(condition.error, target))
        const query = condition.value
        for (const key of query.reads) reads.add(key)
        const nested = link(node.action, [...path, 'action'])
        return (ctx) => {
          const result = query.evaluate(ctx.port, ctx.at)
          if (!result.ok) return err(located(result.error, target))
          ctx.checks.push({ path: target, matched: result.value })
          return result.value ? nested(ctx) : undefined
        }
      }
      case 'onRejection': {
        const primary = link(node.action, [...path, 'action']),
          alternative = link(node.fallback, [...path, 'fallback'])
        return (ctx) => {
          const before = ctx.attempts.length + ctx.routes.length
          const result = primary(ctx)
          if (!result || result.ok || ctx.attempts.length + ctx.routes.length === before) return result
          const { error } = result
          // A missing commit flag is ambiguous. A selector never turns
          // arbitrary command failures or partially committed work into retries.
          if (
            error.kind !== 'rejection' ||
            error.phase !== 'runtime' ||
            error.code !== node.code ||
            error.context.committed !== false
          )
            return result
          const fallback = alternative(ctx)
          if (!fallback) return result
          return fallback.ok ? fallback : err(causedBy(fallback.error, error))
        }
      }
    }
  }
  const choose = link(ir.root, ['root'])
  return freeze({
    ir,
    reads: [...reads],
    commands: [...commands],
    connect(port: AgentPort) {
      const { act } = domain.connect(port)
      let active = false
      return Object.freeze({
        step(at?: number): Result<Decision> {
          if (active) return err(issue('behavior.reentrant', { kind: 'rejection', context: { entity } }))
          active = true
          const ctx: Context = { port, at, act, checks: [], attempts: [], routes: [] }
          try {
            const result = choose(ctx)
            if (!result)
              return err(
                issue('behavior.idle', {
                  kind: 'rejection',
                  path: ['root'],
                  context: { entity, committed: false, checks: ctx.checks },
                }),
              )
            if (!result.ok) {
              const { error } = result
              return err({
                ...error,
                context: {
                  ...error.context,
                  behavior: {
                    entity,
                    checks: ctx.checks,
                    attempts: ctx.attempts.map(({ command, path, value }) => ({
                      command,
                      path,
                      ...(value !== undefined && { value }),
                    })),
                  },
                },
              })
            }
            return ok(
              freeze({
                entity,
                receipt: result.value,
                attempts: ctx.attempts,
                checks: ctx.checks,
                routes: ctx.routes,
              }),
            )
          } catch (error) {
            return err(asIssue(error, 'runtime', 'behavior.failed'))
          } finally {
            active = false
          }
        },
      })
    },
  })
}
export const compileBehaviorResult = (source: unknown, domain: DomainPlan) =>
  attempt(() => compileBehavior(source, domain), 'compile', 'behavior.invalid')
export type BehaviorPlan = ReturnType<typeof compileBehavior>
