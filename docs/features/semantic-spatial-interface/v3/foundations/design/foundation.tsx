import * as React from 'react'

// This small role vocabulary is shared by the two examples. It is not an engine schema.
export const roles = [
  'canvas',
  'surface',
  'line',
  'text',
  'muted',
  'action',
  'onAction',
  'focus',
  'danger',
] as const
type Palette = Record<(typeof roles)[number], string>
export type MeterProps = { value: number; label: string }
type ButtonProps = Omit<React.ComponentPropsWithoutRef<'button'>, 'type'> & {
  tone?: 'primary' | 'secondary' | 'danger'
}
export type Foundation = {
  name: string
  colors: { dark: Palette; light: Palette }
  metrics: { unit: number; corner: number; control: number; duration: number; display: string }
  Button: React.ComponentType<ButtonProps>
  Meter: React.ComponentType<MeterProps>
}

export function Button({ tone = 'secondary', ...props }: ButtonProps) {
  return <button {...props} type="button" data-button={tone} />
}

export function meterWith(fill: (percent: number) => React.ReactNode) {
  return function Meter({ value, label }: MeterProps) {
    if (!Number.isFinite(value)) return <span>{label} 확인 불가</span>
    const percent = Math.min(100, Math.max(0, value))
    return (
      <span
        className="track"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        {fill(percent)}
      </span>
    )
  }
}

export const withMeter =
  (Meter: Foundation['Meter']) =>
  (base: Foundation): Foundation => ({ ...base, Meter })

export function variables(design: Foundation, theme: 'dark' | 'light') {
  const { unit, corner, control, duration, display } = design.metrics
  return {
    ...Object.fromEntries(roles.map((role) => ['--' + role, design.colors[theme][role]])),
    '--unit': unit + 'px',
    '--corner': corner + 'px',
    '--control': control + 'px',
    '--duration': duration + 'ms',
    '--display': display,
    '--mark': theme === 'light' ? 'color-mix(in srgb, var(--action), var(--text) 58%)' : 'var(--action)',
    colorScheme: theme,
  } as React.CSSProperties
}
