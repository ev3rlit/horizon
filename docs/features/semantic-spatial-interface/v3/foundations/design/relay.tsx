import * as React from 'react'
import { Button, meterWith, type Foundation } from './foundation'

// A team can keep the common reading contract and supply its own marks and controls.
const Segments = meterWith((percent): React.ReactNode =>
  Array.from({ length: 10 }, (_, i) => (
    <i key={i}>
      <span style={{ width: Math.min(100, Math.max(0, percent * 10 - i * 100)) + '%' }} />
    </i>
  )),
)

export const relay = {
  name: 'Relay',
  colors: {
    dark: {
      canvas: '#111b28',
      surface: '#1c2838',
      line: '#435268',
      text: '#f3f7fb',
      muted: '#adbed5',
      action: '#ffe337',
      onAction: '#151e27',
      focus: '#96d7ff',
      danger: '#ffab92',
    },
    light: {
      canvas: '#fcfaf4',
      surface: '#f2efe5',
      line: '#d7d1c2',
      text: '#192f4c',
      muted: '#526078',
      action: '#ffe337',
      onAction: '#192f4c',
      focus: '#3059a0',
      danger: '#af321f',
    },
  },
  metrics: { unit: 5, corner: 2, control: 40, duration: 80, display: 'var(--mono)' },
  Button: ({ children, ...props }) => (
    <Button {...props}>
      {props.tone === 'primary' && <span aria-hidden="true">↗</span>}
      {children}
    </Button>
  ),
  Meter: Segments,
} satisfies Foundation
