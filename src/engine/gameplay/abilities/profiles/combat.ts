import { fail, finite, freeze } from '../contracts.js'
import { clamp } from '../attributes.js'
import { evaluateQuery, matches } from '../tags.js'
import type { AttributeDefinition } from '../definitions.js'
import type { ExecutionRegistration, RuleRegistration } from '../extensions.js'
import { planBonusThenBase } from './bonus.js'
import {
  attribute,
  bool,
  clamp01,
  configured,
  enumeration,
  fields,
  id,
  number,
  optionalId,
  optionalNumber,
  read,
  tagQuery,
  tags,
} from './parameters.js'
function definition(attributes: readonly AttributeDefinition[], id: string, kind?: 'Normal' | 'Meta') {
  const value = attributes.find((a) => a.id === id)
  if (!value) fail('MissingAttribute', id)
  if (kind && value.kind !== kind) fail('InvalidAttributeKind', id)
  return value
}
export function amountExecution(kind: 'damage' | 'heal'): ExecutionRegistration {
  const config = configured((p) => {
    fields(p, [
      'output',
      'amount',
      'amountSetByCaller',
      'sourceAttribute',
      'targetAttribute',
      'sourceScale',
      'scaleSetByCaller',
      'targetScale',
      'targetValue',
      'targetCapture',
      'multiplierAttributes',
      'scaleByPeriod',
      'minimum',
      'maximum',
      'outputSign',
      ...(kind === 'damage'
        ? ['criticalChanceAttribute', 'criticalMultiplierAttribute', 'criticalTag']
        : []),
    ])
    const minimum = number(p, 'minimum', 0, 0),
      maximum = optionalNumber(p, 'maximum', minimum),
      criticalChance = optionalId(p, 'criticalChanceAttribute'),
      criticalMultiplier = optionalId(p, 'criticalMultiplierAttribute'),
      criticalTag = optionalId(p, 'criticalTag')
    if (
      (criticalChance === undefined) !== (criticalMultiplier === undefined) ||
      (criticalTag !== undefined && criticalChance === undefined)
    )
      fail('InvalidParameter', 'criticalChanceAttribute')
    return {
      output: id(p, 'output'),
      amount: number(p, 'amount', 0),
      amountTag: optionalId(p, 'amountSetByCaller'),
      source: optionalId(p, 'sourceAttribute'),
      scaleTag: optionalId(p, 'scaleSetByCaller'),
      target: optionalId(p, 'targetAttribute'),
      sourceScale: number(p, 'sourceScale', 1),
      targetScale: number(p, 'targetScale', 1),
      targetValue: enumeration(
        p,
        'targetValue',
        ['Current', 'Base', 'Bonus', 'Maximum', 'Missing'],
        'Current',
      ),
      targetCapture: enumeration(p, 'targetCapture', ['Snapshot', 'AtExecution'], 'Snapshot'),
      multipliers: tags(p, 'multiplierAttributes'),
      scaleByPeriod: bool(p, 'scaleByPeriod'),
      minimum,
      maximum,
      sign: enumeration(p, 'outputSign', ['Positive', 'Negative'], 'Positive'),
      criticalChance,
      criticalMultiplier,
      criticalTag,
    }
  })
  return {
    validate: (p) => {
      config(p)
    },
    outputs: (p) => [config(p).output],
    dependencies: (p) => {
      const c = config(p)
      return {
        sourceAttributes: [c.source, ...c.multipliers, c.criticalChance, c.criticalMultiplier].filter(
          (id): id is string => id !== undefined,
        ),
      }
    },
    validateApplication: (p, e, attributes) => {
      const c = config(p),
        output = definition(attributes, c.output)
      if (output.kind === 'Meta' && c.sign === 'Negative') fail('InvalidParameter', 'outputSign')
      if (c.scaleByPeriod && !e.data.period) fail('InvalidParameter', 'scaleByPeriod')
      if (e.data.durationType !== 'Instant' && !e.data.period) fail('InvalidExecutionTiming')
    },
    execute: (ctx, out) => {
      const c = config(ctx.parameters)
      let raw = c.amount
      if (c.amountTag) {
        const value = ctx.setByCaller[c.amountTag]
        if (value === undefined) fail('MissingSetByCaller', c.amountTag)
        raw = finite(raw + value)
      }
      if (c.source)
        raw = finite(
          raw +
            finite(
              attribute(ctx.source, c.source).current *
                c.sourceScale *
                (c.scaleTag ? (ctx.setByCaller[c.scaleTag] ?? 1) : 1),
            ),
        )
      if (c.target)
        raw = finite(
          raw +
            finite(
              read(
                attribute(
                  c.targetCapture === 'Snapshot' ? ctx.snapshotAttributes : ctx.attributes,
                  c.target,
                ),
                c.targetValue,
              ) * c.targetScale,
            ),
        )
      for (const id of c.multipliers) raw = finite(raw * attribute(ctx.source, id).current)
      let scaled = finite(raw * ctx.stackCount)
      if (c.scaleByPeriod) {
        if (ctx.period === null) fail('InvalidParameter', 'scaleByPeriod')
        scaled = finite(scaled * ctx.period)
      }
      if (c.criticalChance && c.criticalMultiplier) {
        const chance = clamp01(attribute(ctx.source, c.criticalChance).current),
          multiplier = attribute(ctx.source, c.criticalMultiplier).current
        if (multiplier < 0) fail('InvalidParameter', 'criticalMultiplierAttribute')
        if (ctx.random() < chance) {
          scaled = finite(scaled * multiplier)
          if (c.criticalTag) out.resultTag(c.criticalTag)
        }
      }
      const value = clamp(scaled, c.minimum, c.maximum)
      out.modify(c.output, c.sign === 'Negative' ? -value : value)
    },
  }
}
export function mitigation(): RuleRegistration {
  const config = configured((p) => {
    fields(p, [
      'damage',
      'armorConstant',
      'armor',
      'reduction',
      'flatReduction',
      'penetration',
      'maxReduction',
      'minimumDamage',
      'bypassQuery',
    ])
    const armor = optionalId(p, 'armor'),
      reduction = optionalId(p, 'reduction'),
      flat = optionalId(p, 'flatReduction'),
      constant = number(p, 'armorConstant', 100, 0)
    if (!armor && !reduction && !flat) fail('InvalidParameter', 'armor')
    if (constant === 0) fail('InvalidParameter', 'armorConstant')
    return {
      damage: id(p, 'damage'),
      constant,
      armor,
      reduction,
      flat,
      penetration: optionalId(p, 'penetration'),
      maxReduction: number(p, 'maxReduction', 1, 0, 1),
      minimum: number(p, 'minimumDamage', 0, 0),
      bypass: tagQuery(p, 'bypassQuery'),
    }
  })
  return {
    validate: (p) => {
      config(p)
    },
    dependencies: (p) => {
      const c = config(p)
      return { sourceAttributes: c.penetration ? [c.penetration] : [] }
    },
    claims: (p) => ({ transformsMeta: [config(p).damage] }),
    validateAttributes: (p, attributes) => {
      const c = config(p)
      definition(attributes, c.damage, 'Meta')
      for (const id of [c.armor, c.reduction, c.flat]) if (id) definition(attributes, id, 'Normal')
    },
    execute: (ctx, out) => {
      const c = config(ctx.parameters)
      if (!Object.hasOwn(ctx.meta, c.damage)) return
      const incoming = Math.max(0, ctx.meta[c.damage]!)
      if (
        evaluateQuery(c.bypass, (t) =>
          [ctx.effectId, ...ctx.assetTags].some((owned) => matches(owned, t)),
        )
      ) {
        out.setMeta(c.damage, incoming)
        return
      }
      const flat = c.flat ? Math.max(0, attribute(ctx.attributes, c.flat).current) : 0,
        p = c.penetration ? clamp01(attribute(ctx.source, c.penetration).current) : 0,
        r = c.reduction ? clamp01(attribute(ctx.attributes, c.reduction).current) : 0,
        a = c.armor ? Math.max(0, attribute(ctx.attributes, c.armor).current) : 0
      const denominator = finite(c.constant + finite(a * (1 - p))),
        ratio = Math.max(finite((c.constant / denominator) * (1 - r)), 1 - c.maxReduction)
      out.setMeta(
        c.damage,
        Math.max(finite(Math.max(0, incoming - flat) * ratio), Math.min(c.minimum, incoming)),
      )
    },
  }
}
export function health(): RuleRegistration {
  const config = configured((p) => {
    fields(p, [
      'health',
      'damage',
      'healing',
      'shield',
      'immunityQuery',
      'overhealShield',
      'overhealRatio',
      'depletedEvent',
      'restoredEvent',
      'damagedEvent',
      'damageDealtEvent',
    ])
    const health = id(p, 'health'),
      damage = optionalId(p, 'damage'),
      healing = optionalId(p, 'healing'),
      shield = optionalId(p, 'shield'),
      overhealShield = optionalId(p, 'overhealShield')
    if (!damage && !healing) fail('InvalidParameter', 'damage')
    if (
      health === shield ||
      health === overhealShield ||
      (damage && damage === healing) ||
      (overhealShield && !healing)
    )
      fail('InvalidParameter', 'health')
    return {
      health,
      damage,
      healing,
      shield,
      overhealShield,
      overhealRatio: number(p, 'overhealRatio', 1, 0),
      immunity: tagQuery(p, 'immunityQuery'),
      depletedEvent: optionalId(p, 'depletedEvent'),
      restoredEvent: optionalId(p, 'restoredEvent'),
      damagedEvent: optionalId(p, 'damagedEvent'),
      damageDealtEvent: optionalId(p, 'damageDealtEvent'),
    }
  })
  return {
    validate: (p) => {
      config(p)
    },
    claims: (p) => {
      const c = config(p)
      return {
        consumesMeta: [c.damage, c.healing].filter((id): id is string => id !== undefined),
        ownsAttributes: [c.health],
      }
    },
    validateAttributes: (p, attributes) => {
      const c = config(p)
      for (const id of [c.health, c.shield])
        if (id && definition(attributes, id, 'Normal').min !== 0) fail('InvalidResourceMinimum', id)
      for (const id of [c.damage, c.healing]) if (id) definition(attributes, id, 'Meta')
      if (c.overhealShield) definition(attributes, c.overhealShield, 'Normal')
    },
    execute: (ctx, out) => {
      const c = config(ctx.parameters),
        hasDamage = c.damage !== undefined && Object.hasOwn(ctx.meta, c.damage),
        hasHealing = c.healing !== undefined && Object.hasOwn(ctx.meta, c.healing)
      if (!hasDamage && !hasHealing) return
      const requestedDamage = hasDamage ? (ctx.initialMeta[c.damage!] ?? 0) : 0,
        requestedHealing = hasHealing ? (ctx.initialMeta[c.healing!] ?? 0) : 0,
        mitigatedDamage = hasDamage ? ctx.meta[c.damage!]! : 0,
        healing = hasHealing ? ctx.meta[c.healing!]! : 0
      if ([requestedDamage, requestedHealing, mitigatedDamage, healing].some((n) => n < 0))
        out.reject('NegativeMeta')
      const start = out.resources()
      for (const id of [c.health, c.shield])
        if (id) {
          const a = attribute(start.attributes, id)
          if (
            a.min !== 0 ||
            start.contributions.some((m) => m.active && m.attribute === id && m.operation !== 'Add')
          )
            out.reject('UnsupportedResourceState')
        }
      let damage = mitigatedDamage,
        shieldAbsorbed = 0,
        healthLost = 0,
        healthGained = 0,
        overhealConverted = 0
      if (hasDamage && evaluateQuery(c.immunity, (t) => (ctx.tags[t] ?? 0) > 0)) {
        damage = 0
        out.resultTag('Result.Immune')
      }
      const consume = (id: string, amount: number) => {
        if (amount <= 0) return 0
        const receipt = out.spend(planBonusThenBase(out.resources(), { [id]: amount }, true))
        const change = receipt.changes[id]
        return change ? finite(change.before - change.after) : 0
      }
      if (c.shield) shieldAbsorbed = consume(c.shield, damage)
      healthLost = consume(c.health, Math.max(0, damage - shieldAbsorbed))
      if (hasHealing) {
        const before = attribute(out.resources().attributes, c.health)
        if (before.max === undefined) fail('MissingMaximum', c.health)
        const amount = Math.min(healing, Math.max(0, before.max - before.current))
        if (amount > 0) out.modifyBase(c.health, amount)
        healthGained = Math.max(
          0,
          finite(attribute(out.resources().attributes, c.health).current - before.current),
        )
        if (c.overhealShield) {
          const amount = finite(Math.max(0, healing - healthGained) * c.overhealRatio),
            before = attribute(out.resources().attributes, c.overhealShield).base
          if (amount > 0) out.modifyBase(c.overhealShield, amount)
          overhealConverted = Math.max(
            0,
            finite(attribute(out.resources().attributes, c.overhealShield).base - before),
          )
        }
      }
      if (hasDamage) out.setMeta(c.damage!, 0)
      if (hasHealing) out.setMeta(c.healing!, 0)
      const details = freeze({
        health: c.health,
        requestedDamage,
        mitigatedDamage,
        shieldAbsorbed,
        healthLost,
        requestedHealing,
        healthGained,
        overhealConverted,
      })
      out.afterExecution((final) => {
        out.report({ ...details, resultTags: final.resultTags })
        const actualDamage = finite(shieldAbsorbed + healthLost),
          payload = (magnitude: number) => ({
            ...details,
            magnitude,
            effectId: ctx.effectId,
            assetTags: ctx.assetTags,
            resultTags: final.resultTags,
            executionId: ctx.executionId,
            actionId: ctx.actionId,
            parentExecutionId: ctx.parentExecutionId,
            sourceId: ctx.originSourceId,
            targetId: ctx.targetId,
          })
        if (actualDamage > 0) {
          if (c.damagedEvent) out.queueEvent(c.damagedEvent, payload(actualDamage))
          if (c.damageDealtEvent && ctx.originSourceId !== null && ctx.originSourceId !== ctx.targetId)
            out.queueEvent(c.damageDealtEvent, payload(actualDamage), {
              receiverId: ctx.originSourceId,
            })
        }
        const initial = attribute(ctx.attributes, c.health).current,
          after = attribute(final.attributes, c.health).current
        if (initial > 0 && after === 0 && c.depletedEvent)
          out.queueEvent(c.depletedEvent, payload(actualDamage))
        if (initial === 0 && after > 0 && c.restoredEvent)
          out.queueEvent(c.restoredEvent, payload(healthGained))
      })
    },
  }
}
