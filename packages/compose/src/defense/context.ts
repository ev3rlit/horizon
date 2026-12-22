import { rows as r } from 'everlight-engine/composition'
import { attribute, credit, data, div, state, type Value } from '../index.js'
import type { Defense } from './model.js'

export function terms(c: Defense) {
  const { keys: k, base, attributes } = c
  const { get } = r
  const field = (row: Value, field: string) => get(row, field)
  const kind = (row: Value) => field(row, 'kind')
  const unit = (row: Value, key: string) => get(data('units'), field(row, k.species), key)
  const tower = (row: Value, key: string) => get(data('towers'), kind(row), key)
  const tier = (row: Value, key: string) => get(tower(row, key), field(row, 'tier'))
  const site = (row: Value) => get(data('sites'), field(row, 'spot'))
  const path = (lane: Value) => get(data('routes'), lane)
  const route = (row: Value) => path(field(row, 'lane'))
  const position = (row: Value) => r.op('pointAt', route(row), field(row, 'd'))
  const progress = (row: Value) => div(field(row, 'd'), field(route(row), 'length'))
  const pulse = (kind: Value, p: Value, fields: Record<string, Value> = {}) =>
    r.emit('Pulse', r.fields({ kind, p, ...fields }))
  const stat = (key: string) => attribute(base.id, key)
  const pay = (key: string, amount: Value, limit?: number) => credit(base.id, key, amount, limit)
  const speed = (lane: Value) => attribute(lane, attributes.velocity)
  const passive = (row: Value) => r.not(tower(row, 'attack'))
  return {
    unit,
    tower,
    tier,
    site,
    path,
    position,
    progress,
    pulse,
    stat,
    pay,
    speed,
    passive,
    units: state(k.units),
    wave: state(k.wave),
    towers: state('towers'),
    phase: state('phase'),
  }
}
