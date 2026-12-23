import { createContext, useContext, type ComponentType, type CSSProperties } from 'react'
import { Button, type ButtonProps } from '../shared/Button'
import { Readings, Ticket, type StatsProps, type DepartureProps } from './signage'

// These names and slots belong to this demo. The engine receives none of them.
export type Tokens = Record<`--${string}`, string | number>
export type Design = {
  tokens: Tokens & CSSProperties
  components: {
    Button: ComponentType<ButtonProps>
    Departure: ComponentType<DepartureProps>
    Stats: ComponentType<StatsProps>
  }
}
export type Change = { tokens?: Tokens; components?: Partial<Design['components']> }
export function composeDesign(base: Design, ...changes: Change[]): Design {
  return changes.reduce<Design>(
    (design, change) => ({
      tokens: { ...design.tokens, ...change.tokens },
      components: { ...design.components, ...change.components },
    }),
    base,
  )
}
export const coast: Design = {
  tokens: {
    '--ink': '#192f4c',
    '--red': '#ca3c36',
    '--paper': '#fffcf6',
    '--sky': '#c1def2',
    '--line': '#afc4d4',
    '--carbon': '#141c27',
    '--signal': '#ffe337',
    '--margin': '3.5vw',
    '--rail-font': "'IBM Plex Mono',monospace",
    '--control-radius': '.42rem',
    '--corner': '2px',
    '--press-duration': '160ms',
  },
  components: { Button, Departure: Ticket, Stats: Readings },
}
export const DesignContext = createContext(coast)
export const useDesign = () => useContext(DesignContext)
