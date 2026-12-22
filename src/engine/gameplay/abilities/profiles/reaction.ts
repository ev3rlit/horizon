import { fail, finite, record } from '../contracts.js'
import { evaluateQuery, matches, tag, visitQueryTags } from '../tags.js'
import type { AbilityRegistration } from '../runtime.js'
import { configured, enumeration, fields, id, number, optionalId, tagQuery, tags } from './parameters.js'
export function eventEffect(): AbilityRegistration {
  const config = configured((p) => {
    fields(p, [
      'effect',
      'target',
      'magnitudeTag',
      'scale',
      'scaleAttribute',
      'ignoreQuery',
      'addAssetTags',
    ])
    return {
      effect: id(p, 'effect'),
      target: enumeration(p, 'target', ['Self', 'EventSource', 'EventTarget']),
      magnitudeTag: id(p, 'magnitudeTag'),
      scale: number(p, 'scale', 1),
      scaleAttribute: optionalId(p, 'scaleAttribute'),
      ignore: tagQuery(p, 'ignoreQuery'),
      assetTags: tags(p, 'addAssetTags'),
    }
  })
  return {
    validate: (p, definitions) => {
      definitions.effect(config(p).effect)
    },
    dependencies: (p) => {
      const c = config(p)
      const reads = ['Effect.' + c.effect]
      if (c.scaleAttribute) reads.push(c.scaleAttribute)
      visitQueryTags(c.ignore, (name) => reads.push(name))
      return { reads, writes: [], emits: [] }
    },
    execute: (context) => {
      const c = config(context.parameters),
        event = context.triggerEvent
      if (!event) fail('InvalidEventPayload')
      const payload = record(event.payload),
        magnitude = finite(payload.magnitude),
        effectId = tag(payload.effectId)
      if (!Array.isArray(payload.assetTags) || !Array.isArray(payload.resultTags))
        fail('InvalidEventPayload')
      const assetTags = payload.assetTags.map(tag)
      payload.resultTags.forEach(tag)
      if (typeof payload.executionId !== 'string' || typeof payload.actionId !== 'string')
        fail('InvalidEventPayload')
      if (evaluateQuery(c.ignore, (t) => [effectId, ...assetTags].some((owned) => matches(owned, t)))) {
        context.end()
        return
      }
      const targetId =
        c.target === 'Self'
          ? context.ownerId
          : c.target === 'EventSource'
            ? event.sourceId
            : event.targetId
      if (targetId === undefined) {
        context.end()
        return
      }
      const target = context.isTargetValid(targetId)
      if (target.status !== 'Succeeded' || !target.value) {
        context.end()
        return
      }
      let amount = finite(magnitude * c.scale)
      if (c.scaleAttribute) {
        const value = context.readAttribute(c.scaleAttribute)
        if (value.status !== 'Succeeded') fail(value.failures[0]!.code)
        amount = finite(amount * value.value.current)
      }
      if (amount <= 0) {
        context.end()
        return
      }
      if (context.hasCommitments) {
        const commit = context.commit('EventEffect')
        if (commit.status !== 'Succeeded') {
          context.end()
          return
        }
      }
      context.applyTo(targetId, c.effect, {
        setByCaller: { [c.magnitudeTag]: amount },
        assetTags: c.assetTags,
        actionId: payload.actionId,
        parentExecutionId: payload.executionId,
      })
      context.end()
    },
  }
}
