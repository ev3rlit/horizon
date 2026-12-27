import { EngineFault, issue, type EngineIssue, type Result } from '../../../engine/src/result'
import type { Personal } from '../model/personal'

export interface FileEntry {
  kind: 'file' | 'folder'
  path: string
  identity?: string
  readOnly?: boolean
  denied?: true
}
export type Snapshot = {
  documentId: string
  path: string
  identity: string
  hash: string
  text: string
  readOnly: boolean
}
export type Write = {
  session: string
  identity: string
  documentId: string
  revision: number
  path: string
  hash: string
  text: string
}
type Receipt = Omit<Write, 'session' | 'text'> & { identity: string }
export type LibraryStamp = Pick<Snapshot, 'hash' | 'identity'>
type Scope = { session: string }
type Selected = Scope & {
  manifest?: string
  library?: (LibraryStamp & { text: string; readOnly: boolean }) | { error: EngineIssue }
}
type Commands = {
  choose: [{ sample?: 'motion-deformation' }, Selected & { state?: never }]
  resume: [object, (Selected & { state: Personal }) | null]
  'publish-library': [
    Scope & { documentId: string; expected: LibraryStamp | null; text: string },
    LibraryStamp,
  ]
  remember: [Scope & { documentId: string; state: Personal }, void]
  forget: [object, void]
  list: [Scope, FileEntry[]]
  read: [Scope & { path: string }, Snapshot]
  relink: [Scope & Pick<Snapshot, 'documentId' | 'path' | 'identity'> & { from: string }, Snapshot]
  write: [Write, Receipt]
  copy: [Pick<Write, 'session' | 'documentId' | 'path' | 'text'>, string]
  ready: [object, void]
  leave: [{ id: string; allow: boolean }, void]
  watch: [Scope, void]
  unwatch: [Scope, void]
  activate: [Scope, void]
  release: [Scope, void]
}
type Key = keyof Commands
export type HostCommand<K extends Key = Key> = { [P in K]: { kind: P } & Commands[P][0] }[K]
type Change =
  | (Scope & ({ kind: 'changed' } | { kind: 'error'; error: EngineIssue }))
  | { kind: 'close'; id: string; reason: 'quit' | 'window' }
export interface ProjectHost {
  run<K extends Key>(command: HostCommand<K>): Promise<Result<Commands[K][1]>>
  subscribe(listener: (change: Change) => void): () => void
}
declare global {
  interface Window {
    everlightProject?: ProjectHost
  }
}
export async function request<K extends Key>(
  host: ProjectHost,
  command: HostCommand<K>,
): Promise<Commands[K][1]> {
  const response = await host.run<K>(command).catch(() => {
    throw new EngineFault(
      issue('project.connection', { phase: 'effect', message: '앱 연결을 확인하고 다시 시도하세요.' }),
    )
  })
  if (!response.ok) throw new EngineFault(response.error)
  return response.value
}
