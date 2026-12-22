// These helpers only build serializable expressions. There are no runtime callbacks.
import { rows as r } from 'everlight-engine/composition'
const { op, read, get, fields, emit } = r
type V = r.Value
export const add = (a: V, b: V) => op('add', a, b)
export const sub = (a: V, b: V) => op('sub', a, b)
export const mul = (a: V, b: V) => op('mul', a, b)
export const div = (a: V, b: V) => op('div', a, b)
export const lt = (a: V, b: V) => op('lt', a, b)
export const lte = (a: V, b: V) => op('lte', a, b)
export const length = (a: V) => op('length', a)
export const concat = (a: V, ...rest: V[]) => rest.reduce<V>((v, b) => op('concat', v, b), a)
export const cases = (fallback: V, ...pairs: [V, V][]) =>
  pairs.reduceRight<V>((next, [test, value]) => r.choose(test, value, next), fallback)
export const attr = (id: V, key: string) => op('attribute', id, key)
export const lamp = (key: string) => attr('Beacon', key)
export const credit = (key: string, amount: V) => r.invoke('base', 'Beacon', key, add(lamp(key), amount))
export const fleet = read('state.fleet'),
  towers = read('state.towers'),
  phase = read('state.phase')
export const spot = (tower: V) => get(read('data.reefs'), get(tower, 'spot'))
export const spec = (tower: V, key: string) =>
  get(read('data.emplacements'), get(tower, 'kind'), key, get(tower, 'tier'))
export const hull = (ship: V, key: string) => get(read('data.hulls'), get(ship, 'hull'), key)
export const channel = (lane: V) => get(read('data.channels'), lane)
export const progressOf = (ship: V) => div(get(ship, 'd'), get(channel(get(ship, 'lane')), 'length'))
export const point = (ship: V) => op('pointAt', channel(get(ship, 'lane')), get(ship, 'd'))
export const vectorOf = (p: V) => r.letIn('point', p, op('array', read('point.x'), 0, read('point.y')))
export const pulse = (kind: V, p: V, more: Record<string, V> = {}) =>
  emit('Pulse', fields({ kind, p, ...more }))
export const spell = (tower: V) =>
  r.choose(r.eq(get(tower, 'kind'), 'bolt'), read('data.pierce'), read('data.ignite'))
