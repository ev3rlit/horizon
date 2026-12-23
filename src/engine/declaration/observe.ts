import { freeze } from '../declarations.js'
import type { MetricReader } from '../metrics/runtime.js'
import type { WorldInspection, WorldRuntime, WorldSnapshot } from '../worlds/index.js'
import { check, invalid } from './data.js'
import { current, resolve, type Session } from './state.js'
import { querySchema, type Query } from './schema.js'
export function frame(session: Session) {
  const live = current(session)
  return freeze({
    revision: live.revision,
    worlds: live.list().map((h) => live.inspect(h)),
    connections: live.connections(),
    stats: live.stats(),
    diagnostics: live.diagnostics(),
  })
}
export function document(session: Session) {
  const { revision, ir } = current(session)
  return Object.freeze({ revision, ir })
}

type Outputs = {
  'runtime.observe': ReturnType<typeof frame>
  'runtime.declaration': ReturnType<typeof document>
  'runtime.stats': ReturnType<WorldRuntime['stats']>
  'world.inspect': WorldInspection
  'world.metrics': Pick<MetricReader, 'owner' | 'tick' | 'nextTick' | 'values'>
  'world.profile': ReturnType<WorldRuntime['profile']>
  'world.trace': ReturnType<WorldRuntime['trace']>
  'world.graph': ReturnType<WorldRuntime['graph']>
  'snapshot.read': WorldSnapshot
}
export function query<Q extends Query>(session: Session, source: Q): Outputs[Q['op']]
export function query(session: Session, source: Query): Outputs[keyof Outputs] {
  check(source)
  const live = current(session)
  const input = querySchema.parse(source)
  switch (input.op) {
    case 'runtime.observe':
      return frame(session)
    case 'runtime.declaration':
      return document(session)
    case 'runtime.stats':
      return freeze(live.stats())
    case 'snapshot.read':
      return live.slots.get(input.source.id) ?? invalid('snapshot', ['source', 'id'], input.source.id)
    case 'world.inspect':
      return freeze(live.inspect(resolve(live, input.target)))
    case 'world.metrics': {
      const { owner, tick, nextTick, values } = live.metrics(
        resolve(live, input.target),
        input.processor,
      )
      return freeze({ owner, tick, nextTick, values })
    }
    case 'world.profile':
      return freeze(live.profile(resolve(live, input.target)))
    case 'world.trace':
      return freeze(live.trace(resolve(live, input.target)))
    case 'world.graph':
      return freeze(live.graph(resolve(live, input.target)))
  }
}
