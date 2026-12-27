import { z } from 'zod'
import {
  above,
  add,
  attempt,
  choose,
  defineFeatureResult,
  duration,
  emit,
  ensure,
  entity,
  equals,
  err,
  event,
  field,
  guard,
  integerInput,
  issue,
  ok,
  payload,
  ref,
  relation,
  relationType,
  rule,
  sequence,
  targeted,
  when,
  type Expression,
  type GamePart,
  type GamePlan,
  type Output,
  type Result,
} from '../composition/index.js'
import { sameData } from '../declarations.js'
import type { GamePort } from '../domains/execution.js'
import { id } from '../identifier.js'
import { EngineFault } from '../result.js'
import { ability, affords, cooldown, damage, ready, spend } from './ability.js'
import { strike } from './combat.js'

const shot = strike.schema.extend({ target: id })
type Shot = z.infer<typeof shot>
const group = z.strictObject({ id, strikes: z.array(shot).min(1).max(32) })

// Use the same predicates in the read-only selection and the atomic game
// rule. A stale selection can therefore never give a player a free hit.
function eligibility({ actor, target, cost }: Shot) {
  return [
    ['actor.depleted', above(ref(actor, 'health'), 0)],
    ['ability.cooldown', ready(ref(actor, 'readyAt'))],
    ['ability.resource', affords(ref(actor, 'energy'), cost)],
    ['target.shielded', equals(ref(target, 'shield'), 0)],
    ['target.depleted', above(ref(target, 'health'), 0)],
  ] as const
}

function resolve(id: string, strikes: Shot[]) {
  const hits = new Map<string, Expression>()
  const selected = (s: Shot) => above(payload(s.id), 0)
  for (const s of strikes) {
    const hit = choose(selected(s), s.damage, 0)
    const prior = hits.get(s.target)
    hits.set(s.target, prior === undefined ? hit : add(prior, hit))
  }
  const fields = strikes.map((s) => field(s.id, integerInput(0, strikes.length)))
  return entity(
    id,
    strikes.map(({ id, target, ...values }) => relation(id, target, values)),
    rule(
      'simultaneousStrikes',
      when(
        targeted(event(id, fields)),
        ability(
          sequence(
            strikes.map((s) =>
              guard(
                selected(s),
                eligibility(s).map(([code, test]) => ensure(test, code)),
              ),
            ),
          ),
          sequence(
            strikes.map((s) =>
              guard(
                selected(s),
                cooldown(ref(s.actor, 'readyAt'), duration(s.cooldown)),
                spend(ref(s.actor, 'energy'), s.cost),
              ),
            ),
          ),
          sequence(
            Array.from(hits, ([target, amount]) =>
              guard(above(amount, 0), damage(ref(target, 'health'), amount)),
            ),
          ),
          // Rank zero skips a shot. Equal positive ranks preserve declaration
          // order for local callers. A host assigns one rank per accepted seat.
          sequence(
            strikes.map((_, rank) =>
              sequence(
                strikes.map((s) =>
                  guard(equals(payload(s.id), rank + 1), emit('contact', ref(s.target, 'health'))),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  )
}

/** Compose individual strikes and a named simultaneous rule that emits contacts in ranked order.
 * Each strike has a distinct actor and a fixed target, and several strikes may hit the same target. */
export const simultaneousStrikes = defineFeatureResult(group, ({ id, strikes }): Result<GamePart[]> => {
  const parts: GamePart[] = []
  const actors = new Set<string>()
  const events = new Set([id])
  for (const [i, { target: _target, ...spec }] of strikes.entries()) {
    if (actors.has(spec.actor) || events.has(spec.id)) {
      const key = actors.has(spec.actor) ? 'actor' : 'id'
      return err(
        issue('ability.conflict', {
          kind: 'rejection',
          phase: 'compile',
          path: ['strikes', i, key],
        }),
      )
    }
    actors.add(spec.actor)
    events.add(spec.id)
    const single = strike(spec)
    if (!single.ok)
      return err(
        issue(single.error.code, {
          ...single.error,
          path: ['strikes', i, ...single.error.path],
        }),
      )
    parts.push(
      single.value,
      relationType(spec.id, [], ['health', 'shield'], {
        outgoing: { max: 1 },
        fields: {
          actor: { type: 'string' },
          cost: { type: 'integer' },
          damage: { type: 'integer' },
          cooldown: { type: 'string' },
        },
      }),
    )
  }
  return ok([...parts, resolve(id, strikes)])
})

function invalid(id: string): never {
  throw new EngineFault(
    issue('ability.simultaneous', {
      phase: 'compile',
      kind: 'rejection',
      context: { id },
    }),
  )
}

type Hit = { event: string; target: string }
type Outcome = Result<readonly Output[]>

// Rebuild the declaration from the serialized target relations. Do not trust
// a matching name alone, or a resolver whose individual strike was replaced.
export function linkSimultaneous(game: GamePlan, id: string, events: readonly string[]) {
  const entity = game.ir.entities.find((entry) => entry.id === id)
  if (
    !entity?.relations ||
    !sameData(
      entity.relations.map((r) => r.id),
      events,
    )
  )
    invalid(id)
  const options = group.safeParse({
    id,
    strikes: entity.relations.map((r) => ({ ...r.fields, id: r.id, target: r.to })),
  })
  if (!options.success) invalid(id)
  const expansion = simultaneousStrikes(options.data)
  if (!expansion.ok) invalid(id)
  for (const part of expansion.value) {
    if (!('kind' in part)) invalid(id)
    if (part.kind === 'entity' && !sameData(part, entity)) invalid(id)
    if (
      part.kind === 'system' &&
      !sameData(
        part,
        game.ir.systems.find((s) => s.id === part.id),
      )
    )
      invalid(id)
  }
  const targets = new Map(entity.relations.map((r) => [r.id, r.to]))
  const predicates = new Map(
    options.data.strikes.map((s) => [
      s.id,
      eligibility(s).map(([code, test]) => {
        const compiled = game.predicate(id, test)
        if (!compiled.ok) throw new EngineFault(compiled.error)
        return { code, test: compiled.value }
      }),
    ]),
  )
  function run(port: GamePort, inputUs: number, hits: readonly Hit[]): Result<readonly Outcome[]> {
    return attempt(() => {
      const active = new Map<string, number>()
      const seen = new Set<string>()
      const view = { tick: inputUs, read: (field: Parameters<GamePort['read']>[0]) => port.read(field) }
      const decisions = hits.map((hit) => {
        if (seen.has(hit.event) || !targets.has(hit.event) || targets.get(hit.event) !== hit.target)
          throw new EngineFault(issue('ability.target'))
        seen.add(hit.event)
        for (const { code, test } of predicates.get(hit.event)!) {
          const valid = test.evaluate(view)
          if (!valid.ok) throw new EngineFault(valid.error)
          if (!valid.value) return err(issue(code, { kind: 'rejection', context: { committed: false } }))
        }
        active.set(hit.event, active.size + 1)
      })
      const outputs = new Map<string, Output>()
      if (active.size) {
        const values = Object.fromEntries(
          Array.from(targets.keys(), (name) => [name, active.get(name) ?? 0]),
        )
        const result = port.trySend(id, values, id)
        if (!result.ok) throw new EngineFault(result.error)
        const contacts = result.value.filter(
          (output) => output.entity === id && output.name === 'contact',
        )
        if (contacts.length !== active.size) throw new EngineFault(issue('ability.outputs'))
        active.forEach((rank, event) => outputs.set(event, contacts[rank - 1]))
      }
      return decisions.map((rejection, i) => rejection ?? ok([outputs.get(hits[i].event)!]))
    })
  }
  return Object.assign(run, { target: (event: string) => targets.get(event) })
}
