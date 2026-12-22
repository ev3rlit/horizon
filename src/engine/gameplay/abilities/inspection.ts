import type { ProcessorDependencies } from '../../composition/processor.js'
import type { AbilityGrant, Definition, ExtensionReference, Magnitude } from './definitions.js'
import type { Calculations, SourceDependencies } from './extensions.js'
import { tag, visitQueryTags, type TagQuery } from './tags.js'

/** Conservative union over the library, including definitions that an
 * actor can acquire later. This is not a prediction of a particular cast. */
export function libraryDependencies(
  definitions: Iterable<Definition>,
  inputs: readonly { output: string; event?: string }[],
): ProcessorDependencies {
  const reads = new Set<string>()
  const writes = new Set<string>()
  const emits = new Set<string>()
  const query = (q: TagQuery) => visitQueryTags(q, (name) => reads.add(name))
  const use = (ref?: ExtensionReference) => {
    if (ref) reads.add(ref.id)
  }
  const measure = (m?: Magnitude) => {
    if (!m) return
    if (m.curve) reads.add('Curve.' + m.curve)
    if (m.kind === 'Custom') use(m.extension)
    if (m.kind === 'SetByCaller') reads.add(m.tag)
    if (m.kind === 'Attribute') reads.add(m.from + '.' + m.attribute)
  }
  const grant = (a: AbilityGrant) => {
    reads.add('Ability.' + a.definition)
    if (a.inputTag) reads.add(a.inputTag)
  }
  for (const input of inputs) {
    reads.add('output.' + input.output)
    if (input.event) emits.add(input.event)
  }
  for (const d of definitions) {
    switch (d.kind) {
      case 'Ability': {
        const a = d.data
        reads.add(a.implementation)
        for (const c of a.costs) {
          reads.add(c.attribute)
          writes.add(c.attribute)
        }
        for (const t of a.ownedTags) writes.add(t)
        for (const t of a.triggers) if ('tag' in t) reads.add(t.tag)
        if (a.cooldown) {
          reads.add(a.cooldown)
          reads.add('Effect.' + a.cooldown)
        }
        for (const q of [a.cancelQuery, a.blockQuery, a.requirements, a.targetRequirements]) query(q)
        a.customRequirements.forEach(use)
        if (typeof a.canCancel !== 'boolean') use(a.canCancel)
        use(a.spendPolicy)
        use(a.compensation)
        break
      }
      case 'Effect': {
        const e = d.data
        if (e.cue) emits.add(e.cue)
        for (const t of e.grantedTags) writes.add(t)
        for (const q of [e.blockAbilities, e.ongoing, e.immunity, e.removeEffectsQuery, e.requirements])
          query(q)
        for (const m of e.modifiers) {
          writes.add(m.attribute)
          query(m.source)
          query(m.target)
          measure(m.magnitude)
        }
        measure(e.duration)
        measure(e.period)
        use(e.stacking.key)
        if (e.stacking.overflowEffect) reads.add('Effect.' + e.stacking.overflowEffect)
        for (const f of e.followUps) reads.add('Effect.' + f.effect)
        e.grantedAbilities.forEach(grant)
        e.executions.forEach(use)
        break
      }
      case 'AbilitySet':
        for (const t of d.data.tags) writes.add(t)
        for (const ref of d.data.attributes) reads.add('AttributeSet.' + ref)
        for (const e of d.data.effects) reads.add('Effect.' + e.definition)
        d.data.abilities.forEach(grant)
        break
      case 'AttributeSet':
        for (const a of d.data.attributes) {
          if (a.maximumAttribute) reads.add(a.maximumAttribute)
          for (const t of a.thresholds) writes.add(t.tag)
          a.rules.forEach(use)
        }
        break
    }
  }
  return { reads: [...reads], writes: [...writes], emits: [...emits] }
}

/** Reuse the same explicit source capture, rule ownership and output
 * contracts that outgoing specifications use. Never invoke execute/plan. */
export function calculationDependencies(
  calculations: Calculations,
  ref: ExtensionReference,
): ProcessorDependencies {
  const reads: string[] = []
  const writes: string[] = []
  const source = (registration: SourceDependencies) => {
    const deps = calculations.dependenciesOf(registration, ref.parameters)
    for (const a of deps.sourceAttributes ?? []) reads.push('Source.' + a)
    for (const t of deps.sourceTags ?? []) reads.push('Source.Tag.' + t)
    for (const s of deps.sourceStacks ?? []) reads.push('Source.Stack.' + s)
  }
  switch (ref.kind) {
    case 'MagnitudeCalculation':
      source(calculations.magnitudes[ref.id])
      break
    case 'StackKey':
      source(calculations.stackKeys[ref.id])
      break
    case 'ExecutionCalculation': {
      const entry = calculations.executions[ref.id]
      source(entry)
      for (const name of entry.outputs?.(ref.parameters) ?? []) writes.push(tag(name))
      break
    }
    case 'AttributeRule': {
      const rule = calculations.rules[ref.id]
      source(rule)
      const claims = rule.claims?.(ref.parameters)
      for (const m of [...(claims?.consumesMeta ?? []), ...(claims?.transformsMeta ?? [])]) {
        reads.push(tag(m))
        writes.push(m)
      }
      for (const a of claims?.ownsAttributes ?? []) writes.push(tag(a))
      break
    }
  }
  return { reads, writes, emits: [] }
}
