import { freeze } from '../declarations.js'
import { compareData } from '../worlds/diff.js'
import { asIssue, attempt, EngineFault } from '../result.js'
import { check, invalid } from './data.js'
import { normalize, planFor, linked } from './compiler.js'
import { run, close, type Session } from './state.js'
import { frame, query } from './observe.js'
import { execute } from './operations.js'
import { apply } from './reconcile.js'
import { requestSchema } from './schema.js'

export function diff(before: unknown, after: unknown, limit = 128) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 65536) invalid('limit', ['limit'])
  return compareData(normalize(before), normalize(after), limit)
}

export function explain(input: unknown, id?: string) {
  const plan = planFor(input)
  const { ir, hash, dependencies } = plan
  const library = linked(plan)
  const definitions = ir.definitions
    .filter((d) => !id || d.id === id || d.game.entities.some((row) => row.id === id))
    .map((d) => ({
      id: d.id,
      entities: d.game.entities.map((row) => row.id),
      scenes: d.scenes,
      rules: library.definition(d.id).plan.graph.rules,
    }))
  const instances = Object.values(ir.instances).filter((i) => !id || i.id === id || i.definition === id)
  const routes = ir.routes.filter(
    (r) => !id || r.id === id || r.from.world.id === id || r.to.world.id === id,
  )
  const scenes = ir.scenes
    .filter((s) => !id || s.id === id || s.game.entities.some((row) => row.id === id))
    .map((s) => ({ id: s.id, entities: s.game.entities.map((row) => row.id) }))
  if (id && !definitions.length && !instances.length && !routes.length && !scenes.length)
    invalid('reference', ['id'], id)
  return freeze({ hash, definitions, instances, scenes, routes, dependencies })
}

export function dispatch(session: Session, source: unknown) {
  return attempt(
    () => {
      check(source)
      const request = requestSchema.parse(source)
      if (request.verb === 'observe') return frame(session)
      try {
        switch (request.verb) {
          case 'apply':
            return apply(session, request.change)
          case 'execute':
            return execute(session, request.operation)
          case 'query':
            return query(session, request.query)
        }
      } catch (error) {
        const problem = asIssue(error)
        const field = { apply: 'change', execute: 'operation', query: 'query' }[request.verb]
        throw new EngineFault({ ...problem, path: [field, ...problem.path] })
      }
    },
    'runtime',
    'runtime.request',
  )
}

/** A file invocation owns one short-lived session. Long-lived clients call
 * dispatch against their own session to retain revisions and snapshot slots. */
export function simulate(input: unknown, program: unknown = []) {
  check(program)
  const requests = requestSchema.array().max(4096).parse(program)
  const session = run(input)
  try {
    const results = requests.map((request, index) => {
      const result = dispatch(session, request)
      if (!result.ok) throw new EngineFault({ ...result.error, path: [index, ...result.error.path] })
      return result.value
    })
    return freeze({ results, frame: frame(session) })
  } finally {
    close(session)
  }
}
