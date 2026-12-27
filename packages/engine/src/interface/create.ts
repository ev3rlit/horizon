import { createSourceHost, type InterfaceSource } from './connection.js'
import { createBoundHost } from './host.js'
import type { PublicDescription } from './public.js'

type Descriptions = Readonly<Record<string, PublicDescription>>

/** Bind declared targets to authenticated endpoints, or attach owner sources with a private basis allocator.
 * Keep the host private and pass only its client to a transport. Never infer the protocol from player input. */
export function createInterfaceHost(descriptions: Descriptions): ReturnType<typeof createBoundHost>
export function createInterfaceHost(
  sources: readonly InterfaceSource[],
  allocateBasis: () => string,
): ReturnType<typeof createSourceHost>
export function createInterfaceHost(
  ...args: [Descriptions] | [readonly InterfaceSource[], () => string]
) {
  if (args.length === 2) {
    if (!Array.isArray(args[0]) || typeof args[1] !== 'function') throw Error('interface.argument')
    return createSourceHost(args[0], args[1])
  }
  if (Array.isArray(args[0])) throw Error('interface.argument')
  return createBoundHost(args[0])
}
