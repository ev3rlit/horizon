import { createContext, useContext } from 'react'
import type { State } from '../../model'

export interface Session {
  s: State
  act(command: () => void, click?: boolean): void
  readonly saved: boolean
  load(): void
  fresh(): void
}
export const SessionContext = createContext<Session | null>(null)
export function useSession() {
  const value = useContext(SessionContext)
  if (!value) throw new Error('Mount the game session before rendering actions')
  return value
}
