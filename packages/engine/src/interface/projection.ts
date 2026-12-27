import { checkTree, freeze, sameData } from '../declarations.js'
import { compileInterface, type InterfaceSnapshot } from './ports.js'
import type { PublicAction, PublicDescription, PublicView } from './public.js'

// Each table belongs to one live owner instance. No run label can reopen another table.
export function projections(descriptions: Readonly<Record<string, PublicDescription>>) {
  checkTree(descriptions)
  const plans = new Map(
    Object.entries(descriptions).map(([id, raw]) => {
      const spec = compileInterface(raw.definition).definition
      const { test } = raw
      const compatible =
        'field' in test
          ? spec.goal.fields.length === 1 &&
            spec.goal.fields[0] === test.field &&
            spec.fields[test.field].unit === test.unit
          : sameData(spec.goal.ratio, test.ratio)
      if (!compatible || !Number.isFinite(test.atLeast)) throw new Error('interface.goal')
      for (const key of Object.keys(spec.actions)) {
        const arg = raw.arguments[key]
        if (!arg?.unit || (arg.resource && spec.fields[arg.resource]?.unit !== arg.unit))
          throw new Error('interface.argument')
      }
      return [id, freeze({ ...structuredClone(raw), definition: spec })] as const
    }),
  )
  const cache = new Map<string, { snapshot: InterfaceSnapshot; view: PublicView }>()
  const active = new Map<object, Map<string, string>>()
  const owners = new Map<string, { run: string; generation: number }>()
  function release(token: string) {
    for (const targets of active.values()) if ([...targets.values()].includes(token)) return
    cache.delete(token)
  }
  let builds = 0
  function resolve(scope: object, id: string, s: InterfaceSnapshot) {
    checkTree(s)
    const plan = plans.get(id)
    if (!plan || plan.definition.clock !== s.clock || plan.definition.target !== s.target)
      throw new Error('interface.target')
    const owner = owners.get(id)
    if (owner && (owner.run !== s.run || owner.generation !== s.generation)) return
    if (!owner) owners.set(id, { run: s.run, generation: s.generation })
    const token = JSON.stringify([
      id,
      s.subject,
      s.revision,
      Object.keys(s.values).sort(),
      Object.keys(s.actions).sort(),
    ])
    const targets = active.get(scope) ?? new Map<string, string>()
    active.set(scope, targets)
    const previous = targets.get(id)
    if (previous && previous !== token) {
      const prior = cache.get(previous)?.snapshot
      targets.delete(id)
      release(previous)
      if (
        prior &&
        prior.revision === s.revision &&
        prior.commit === s.commit &&
        prior.timeUs === s.timeUs
      )
        return
    }
    targets.set(id, token)
    const last = cache.get(token)
    // Re-read the authorized fields and predicate even on a hit. A changed grant
    // or value under an unchanged stamp invalidates outstanding submission bases.
    if (last && sameData(last.snapshot, s)) return last.view
    cache.delete(token)
    if (
      last &&
      last.snapshot.commit === s.commit &&
      last.snapshot.timeUs === s.timeUs &&
      last.snapshot.generation === s.generation &&
      last.snapshot.run === s.run
    )
      return
    const { definition } = plan
    const fields = Object.fromEntries(
      Object.entries(s.values).map(([key, value]) => {
        const { meaning, unit } = definition.fields[key]
        return [key, { value, meaning, unit }]
      }),
    )
    const actions: Record<string, PublicAction> = Object.fromEntries(
      Object.entries(s.actions).map(([key, action]) => {
        const { min, max, effects } = definition.actions[key]
        if (!sameData(action, definition.actions[key])) throw new Error('interface.action')
        const { unit, resource } = plan.arguments[key]
        const available =
          resource && Object.hasOwn(fields, resource) ? fields[resource].value : undefined
        return [
          key,
          {
            value: { type: 'integer', min, max, unit },
            effects,
            availability:
              available === undefined ? 'unknown' : available < min ? 'insufficient' : 'ready',
          },
        ]
      }),
    )
    const { run, generation, target, clock, commit, timeUs, subject, revision, condition } = s
    const source = { run, generation, target, clock, commit, timeUs, subject, revision }
    const goal =
      condition !== null &&
      s.goal === definition.goal.id &&
      s.version === (definition.version ?? 1) &&
      definition.goal.fields.every((key) => Object.hasOwn(fields, key))
        ? { id: s.goal, version: s.version, test: plan.test }
        : undefined
    const view = freeze({
      id,
      source,
      fields,
      actions,
      ...(goal ? { goal } : {}),
      condition: goal ? condition : null,
    })
    builds++
    cache.set(token, { snapshot: freeze(structuredClone(s)), view })
    return view
  }
  return {
    plans,
    resolve,
    builds: () => builds,
    forget(scope: object) {
      const keys = active.get(scope)
      active.delete(scope)
      if (keys) for (const token of keys.values()) release(token)
    },
  }
}
