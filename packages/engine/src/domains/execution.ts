import { asIssue, EngineFault, issue, ok, err, type Result, type SourcePath } from '../result.js'
import { missingTarget } from '../composition/fields.js'
import type { GamePlan, Output } from '../composition/simulation.js'
import type { Ref, EventValue } from '../composition/schema.js'
import { defaultFault, bindingFault, commandValue } from './parameters.js'
import { type Domain, type Body, type Command, type Route } from './schema.js'
import { sweepSphere, type Contact, type Point } from './physics.js'

export interface GamePort {
  read(ref: Ref): number
  trySend(event: string, value: EventValue, entity?: string): Result<readonly Output[]>
}
export type Hit = Contact & { entity: string }
export type Presentation = Readonly<{ output: Output; route: Route }>
export type Receipt = Readonly<{
  command: string
  contact?: Hit
  outputs: readonly Output[]
  presentation: readonly Presentation[]
}>

function problem(code: string, path: SourcePath, subject: string): never {
  throw new EngineFault(issue(code, { phase: 'compile', path, context: { subject } }))
}
function resolve(port: GamePort, p: Body['center']): Point {
  const value = (x: number | Ref) => (typeof x === 'number' ? x : port.read(x))
  return [value(p[0]), value(p[1]), value(p[2])]
}
function cast(port: GamePort, op: Extract<Command, { kind: 'sweep' }>, bodies: readonly Body[]) {
  const from = resolve(port, op.from),
    to = resolve(port, op.to)
  let hit: Hit | undefined
  for (const body of bodies) {
    const contact = sweepSphere(from, to, op.radius, resolve(port, body.center), body.radius)
    if (
      contact &&
      (!hit ||
        contact.fraction < hit.fraction ||
        (contact.fraction === hit.fraction && body.entity < hit.entity))
    )
      hit = { ...contact, entity: body.entity }
  }
  return hit
}
function group<T>(index: Map<string, T[]>, key: string, value: T) {
  const list = index.get(key)
  if (list) list.push(value)
  else index.set(key, [value])
}
/** The server and local player use one command linker and one game instance.
 * This module has no runtime dependency on a world, a renderer or audio. */
export function linkDomain(
  game: GamePlan,
  ir: Pick<Domain, 'bodies' | 'bindings' | 'commands' | 'routes'>,
) {
  const entities = new Set(game.ir.entities.map((e) => e.id))
  const layers = new Map<string, Body[]>(),
    commands = new Map<string, Command>(),
    routes = new Map<string, Route[]>()
  const channels = new Set<string>()
  const outputs = new Set(game.graph.rules.flatMap((rule) => rule.emits))
  function checkLocation(p: Body['center'], path: SourcePath) {
    p.forEach((x, i) => {
      if (typeof x !== 'number' && (!x.entity || !game.has(x)))
        problem('domain.reference', [...path, i], x.component)
    })
  }
  ir.bindings.forEach(({ channel, source }, i) => {
    if (!source.entity || !game.has(source))
      problem('domain.reference', ['bindings', i, 'source'], source.component)
    if (channels.has(channel)) problem('domain.channel', ['bindings', i, 'channel'], channel)
    channels.add(channel)
  })
  ir.bodies.forEach((body, i) => {
    if (!entities.has(body.entity)) problem('domain.entity', ['bodies', i, 'entity'], body.entity)
    checkLocation(body.center, ['bodies', i, 'center'])
    group(layers, body.layer, body)
  })
  ir.commands.forEach((op, i) => {
    if (commands.has(op.id)) problem('domain.duplicate', ['commands', i, 'id'], op.id)
    const fault = defaultFault(op)
    if (fault) problem(fault.code, ['commands', i, ...fault.path], op.id)
    commands.set(op.id, op)
    if (op.kind === 'sweep') {
      checkLocation(op.from, ['commands', i, 'from'])
      checkLocation(op.to, ['commands', i, 'to'])
      const bodies = layers.get(op.layer)
      if (!bodies) problem('domain.layer', ['commands', i, 'layer'], op.layer)
      for (const body of bodies)
        if (!game.accepts(op.event, body.entity))
          problem('domain.event', ['commands', i, 'event'], body.entity + '.' + op.event)
    } else if (!game.accepts(op.event, op.entity)) {
      const error = missingTarget(game, op.event, op.entity, ['commands', i])
      if (error) throw new EngineFault(error)
      problem('domain.event', ['commands', i, 'event'], op.event)
    }
    const binding = bindingFault(op, game.fieldsFor(op.event))
    if (binding) problem(binding.code, ['commands', i, ...binding.path], op.id)
  })
  ir.routes.forEach((route, i) => {
    if (!outputs.has(route.output)) problem('domain.output', ['routes', i, 'output'], route.output)
    group(routes, route.output, route)
  })
  function present(batch: readonly Output[]): readonly Presentation[] {
    return batch.flatMap((output) => (routes.get(output.name) ?? []).map((route) => ({ output, route })))
  }
  function connect(port: GamePort) {
    return {
      act(id: string, value?: EventValue): Result<Receipt> {
        const op = commands.get(id)
        if (!op) return err(issue('domain.command', { kind: 'rejection', context: { id } }))
        try {
          const payload = commandValue(op, value)
          if (!payload.ok) return payload
          const contact = op.kind === 'sweep' ? cast(port, op, layers.get(op.layer)!) : undefined
          if (op.kind === 'sweep' && !contact)
            return err(issue('physics.miss', { kind: 'rejection', context: { id, committed: false } }))
          const outcome = port.trySend(
            op.event,
            payload.value,
            op.kind === 'command' ? op.entity : contact!.entity,
          )
          if (!outcome.ok) return outcome
          const outputs = outcome.value
          return ok({
            command: id,
            ...(contact && { contact }),
            outputs,
            presentation: present(outputs),
          })
        } catch (error) {
          return err(asIssue(error, 'runtime', 'domain.input'))
        }
      },
    }
  }
  return { connect, present }
}
