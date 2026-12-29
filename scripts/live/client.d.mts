import type { Readable, Writable } from 'node:stream'
type Descriptor = {
  kind: 'everlight.live'
  version: 1
  session: string
  token: string
  endpoints: { http?: number; ws?: number; unix?: string; stdio?: true }
  defaultTransport: 'http' | 'ws' | 'unix' | 'stdio'
}
/** Read a host-created project-relative descriptor with local-only endpoints. */
export function readLive(file: string, project?: string): Promise<Descriptor>
/** Connect to a running session using exactly the requested or default adapter. */
export function connectLive(
  file: string,
  transport?: string,
  options?: {
    project?: string
    signal?: AbortSignal
    input?: Readable
    output?: Writable
    onError?: (error: unknown) => void
  },
): Promise<{
  kind: string
  request: (message: unknown) => Promise<unknown>
  call: (method: string, params?: unknown) => Promise<unknown>
  batch: (message: unknown[]) => Promise<unknown>
  subscribe: (
    params: unknown,
    update: (value: unknown) => void,
  ) => Promise<{
    subscriptionId: string
    cursor: number
    snapshot: unknown
    reset: boolean
    unsubscribe: () => Promise<void>
  }>
  close: () => void
}>
