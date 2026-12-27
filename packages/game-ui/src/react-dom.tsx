/** @module React bindings for native interface frames and existing web components. */
import { useLayoutEffect, useRef, useSyncExternalStore, type ComponentPropsWithoutRef } from 'react'
import { mountDOM, type UIOptions, type UIFrame } from './dom.js'

export type InterfaceViewProps = Omit<ComponentPropsWithoutRef<'div'>, 'children'> & {
  frame: UIFrame
  options?: UIOptions
}

/** Keep the mounted DOM host across React commits. A new recipient cancels pending input. */
export function InterfaceView({ frame, options, ...attributes }: InterfaceViewProps) {
  const ref = useRef<HTMLDivElement>(null)
  const view = useRef<ReturnType<typeof mountDOM> | null>(null)
  const live = useRef<UIOptions>({})
  useLayoutEffect(() => {
    const host = mountDOM(ref.current!, live.current)
    view.current = host
    return () => {
      view.current = null
      host.dispose()
    }
  }, [])
  useLayoutEffect(() => {
    const host = view.current!
    if (live.current.onEvent !== options?.onEvent || live.current.authorize !== options?.authorize)
      host.invalidate()
    live.current.onEvent = options?.onEvent
    live.current.authorize = options?.authorize
    host.element.lang = options?.lang ?? attributes.lang ?? ''
    host.element.dir = options?.dir ?? attributes.dir ?? ''
    host.element.setAttribute('aria-label', options?.label ?? 'Interface')
    host.update(frame)
  })
  return <div {...attributes} ref={ref} />
}

/** Read a host-owned stable snapshot without replacing an application's existing component tree. */
export function useInterfaceSnapshot<T>(
  store: { read: () => T; subscribe: (notify: () => void) => () => void },
  server?: () => T,
) {
  return useSyncExternalStore(store.subscribe, store.read, server)
}
export {
  ProviderView,
  reactProviders,
  type ProviderViewProps,
  type ReactProviderProps,
  type ReactProvider,
} from './react-provider.js'
