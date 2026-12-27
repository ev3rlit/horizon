import * as React from 'react'
import { Button, meterWith, type Foundation } from './foundation'

// Studio's graphite surface, mint accent and warm red in a small web palette.
const Continuous = meterWith((percent): React.ReactNode => <span style={{ width: percent + '%' }} />)

export const everlight = {
  name: 'Everlight',
  colors: {
    dark: {
      canvas: '#121418',
      surface: '#1b1e23',
      line: '#373c43',
      text: '#f1f4f7',
      muted: '#a7aeb9',
      action: '#83e8c6',
      onAction: '#10251f',
      focus: '#9bc5ff',
      danger: '#ff9e92',
    },
    light: {
      canvas: '#ffffff',
      surface: '#f3f6f6',
      line: '#d5dbdf',
      text: '#191d24',
      muted: '#52616a',
      action: '#00664f',
      onAction: '#ffffff',
      focus: '#235fc0',
      danger: '#b33329',
    },
  },
  metrics: { unit: 4, corner: 6, control: 36, duration: 140, display: 'var(--sans)' },
  Button,
  Meter: Continuous,
} satisfies Foundation
