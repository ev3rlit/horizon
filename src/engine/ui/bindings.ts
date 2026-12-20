import { keyOf } from '../composition/plan.js'
import { channelValue, type Channel } from '../composition/frame.js'
import type { Frame } from '../time.js'
import { invalid } from '../composition/ports.js'
import type { Game, Ref } from '../composition/schema.js'
import type { GamePlan } from '../composition/simulation.js'
import { asIssue, EngineFault, issue, type EngineIssue, type SourcePath } from '../result.js'
import { observeSignal } from '../signals/observe.js'
import { conversion } from '../units/catalog.js'
import type { UI, UINode } from './schema.js'

type Port = { readonly ir?: Game; read(ref: Ref): number }
export type Values = Readonly<Record<string, number>>
export type ScreenSource = Values | Port
const isPort = (source: ScreenSource): source is Port => typeof source.read === 'function'

type Rotation = { node: UINode; read(port: Port, initial: boolean, values: Values): number }
export type Picture = {
  values: Values
  channels: Partial<Record<Channel, number>>
  angles: ReadonlyMap<UINode, number>
}
export const empty = (): Picture => ({ values: {}, channels: {}, angles: new Map() })
function at(path: SourcePath, problem: EngineIssue): never {
  throw new EngineFault({ ...problem, path: [...path, ...problem.path] })
}

/** Link once per committed tree. Keep samples, never the live game, across
 * resize and layout. A failed read must not change any visible widget. */
export function bindings(tree: UI, game?: GamePlan) {
  const states = new Map<string, { ref: Ref; path: SourcePath }>()
  const channels = new Map<Channel, SourcePath>()
  const fixed = new Map<UINode, number>()
  const rotations: Rotation[] = []
  function visit(node: UINode, path: SourcePath) {
    if ('children' in node) node.children.forEach((item, i) => visit(item, [...path, 'children', i]))
    if ((node.kind === 'progress' || node.kind === 'text') && typeof node.value === 'object') {
      if (node.value.kind === 'frame') {
        const key = node.value.path
        if (!channels.has(key)) channels.set(key, [...path, 'value'])
        return
      }
      const { entity, component } = node.value
      const ref: Ref = Object.freeze({ kind: 'ref', entity, component })
      const name = keyOf(ref)
      if (!states.has(name)) states.set(name, { ref, path: [...path, 'value'] })
    }
    if (node.kind !== 'icon' || !node.rotation) return
    const source = node.rotation
    const root = [...path, 'rotation']
    if (source.kind === 'quantity') {
      fixed.set(node, conversion(source.unit, 'rad', root).apply(source.value))
      return
    }
    if (!game) invalid('ui.gameRequired', root)
    const linked = observeSignal(game, source)
    if (!linked.ok) at(root, linked.error)
    const observer = linked.value
    if (observer.space !== 'scalar')
      invalid('signal.space', [...root, ...observer.origin.space], {
        expected: 'scalar',
        actual: observer.space,
      })
    const radians = conversion(observer.output.unit, 'rad', [...root, ...observer.origin.unit])
    rotations.push({
      node,
      read(port, initial, values) {
        if (initial && observer.reads.some((key) => !Object.hasOwn(values, key))) return 0
        const result = observer.evaluate(port)
        if (!result.ok) at(root, result.error)
        return radians.apply(result.value)
      },
    })
  }
  tree.forEach((node, i) => visit(node, [i]))
  return (frame: Frame | undefined, source: ScreenSource, initial = false): Picture => {
    const samples: Picture['channels'] = {}
    if (frame)
      for (const [channel, path] of channels) {
        try {
          samples[channel] = channelValue(frame, channel)
        } catch (error) {
          throw new EngineFault(
            issue('observation.read', { path, context: { channel }, cause: asIssue(error) }),
          )
        }
      }
    // An explicit dictionary can arrive before the screen or a newly
    // revealed subtree. A live host supplies only the references in use.
    const host = isPort(source) ? source : undefined
    const values: Record<string, number> = host
      ? Object.create(null)
      : initial
        ? (source as Values)
        : { ...(source as Values) }
    if (!rotations.length && (!host || !states.size)) return { values, channels: samples, angles: fixed }
    const port: Port = {
      ir: host?.ir,
      read(ref) {
        const name = keyOf(ref)
        if (host && !Object.hasOwn(values, name)) values[name] = host.read(ref)
        return values[name]
      },
    }
    const angles = rotations.length ? new Map(fixed) : fixed
    for (const item of rotations) angles.set(item.node, item.read(port, initial, values))
    for (const [component, { ref, path }] of states) {
      if (Object.hasOwn(values, component)) continue
      try {
        port.read(ref)
      } catch (error) {
        throw new EngineFault(
          issue('observation.read', { path, context: { component }, cause: asIssue(error) }),
        )
      }
    }
    return { values, channels: samples, angles }
  }
}
