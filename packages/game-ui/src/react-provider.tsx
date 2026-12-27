/** @module Host-owned React code for symbolic provider references in portable widgets. */
import { useLayoutEffect, useSyncExternalStore, type ComponentType, type ReactNode } from 'react'
import type { Fields, Ref, UISession, ViewNode } from 'everlight-engine/ui'
import type { Provider } from 'everlight-engine/ui/authoring'

export type ReactProviderProps = {
  inputs: Readonly<Fields>
  outputs: Readonly<Partial<Record<string, (args?: Fields) => boolean>>>
}
export type ReactProvider = Provider & { Component: ComponentType<ReactProviderProps> }
const address = ({ pkg, id, version }: Ref) => JSON.stringify([pkg, id, version])

/** Link only host-supplied components against the receiving project's approved records.
 * A source can be opened without installing the corresponding implementation. */
export function reactProviders(
  approved: readonly Provider[],
  implementations: readonly ReactProvider[],
) {
  const records = new Map(approved.map((record) => [address(record), record]))
  if (records.size !== approved.length) throw Error('ui.provider: duplicate lock')
  const views = new Map<string, ReactProvider['Component']>()
  for (const implementation of implementations) {
    const key = address(implementation)
    const record = records.get(key)
    if (
      !record ||
      !record.build ||
      record.target !== 'react-dom' ||
      implementation.build !== record.build ||
      implementation.target !== record.target ||
      views.has(key)
    )
      throw Error('ui.provider: ' + key)
    views.set(key, implementation.Component)
  }
  return Object.freeze({ resolve: (ref: Ref) => views.get(address(ref)) })
}

export type ProviderViewProps = {
  session: UISession
  registry: ReturnType<typeof reactProviders>
  /** Absolute use key for a nested provider. Omit for a root provider. */
  nodeKey?: string
  /** The host must explicitly authorize each public output at render and at dispatch. */
  allow?: (key: string, output: string) => boolean
  unavailable?: ReactNode
}
function find(view: ViewNode | null, key: string): ViewNode | undefined {
  if (!view || view.props.hidden) return
  if (view.key === key) return view
  for (const child of view.children) {
    const node = find(child, key)
    if (node) return node
  }
}

/** Embed an existing React component without serializing its implementation or giving it
 * access to the session. Abandoned renders and retired callbacks have no output authority. */
export function ProviderView({
  session,
  registry,
  nodeKey,
  allow,
  unavailable = null,
}: ProviderViewProps) {
  const snapshot = useSyncExternalStore(session.subscribe, session.read, session.read)
  const view = nodeKey === undefined ? snapshot : find(snapshot, nodeKey)
  // Only the committed render may dispatch, including during a React retry.
  let mounted = false
  useLayoutEffect(() => {
    mounted = true
    return () => {
      mounted = false
    }
  })
  if (!view || view.props.hidden) return null
  if (view.kind !== 'provider' || !view.props.ref) return unavailable
  const ref = view.props.ref as Ref
  const Component = registry.resolve(ref)
  if (!Component) return unavailable
  const outputs: Partial<Record<string, (args?: Fields) => boolean>> = Object.create(null)
  const names = view.props.outputNames
  if (view.generation && allow && Array.isArray(names)) {
    for (const name of names) {
      if (typeof name !== 'string' || !allow(view.key, name)) continue
      outputs[name] = (args = {}) => {
        if (!mounted || session.read() !== snapshot || !allow(view.key, name)) return false
        return session.dispatch(view.key, name, args, view.generation).ok
      }
    }
  }
  const key = JSON.stringify([view.key, address(ref), view.generation, Object.keys(outputs)])
  return <Component key={key} inputs={view.props.inputs as Fields} outputs={Object.freeze(outputs)} />
}
