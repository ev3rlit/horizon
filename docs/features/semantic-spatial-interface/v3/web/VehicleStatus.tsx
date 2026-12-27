import * as React from 'react'

export type Amount = Readonly<{ unit: 'durability'; current: number; max: number }>
export type Reading = Readonly<{ title: string; amount: Amount | null }>
export type Props = Reading & { onInspect?: () => void }
type DisplayProps = { amount: Amount; label: string }

export function Gauge({ amount, label }: DisplayProps) {
  return (
    <meter aria-label={label} min={0} max={amount.max} value={amount.current}>
      {amount.current} / {amount.max}
    </meter>
  )
}

export function Fraction({ amount, label }: DisplayProps) {
  return (
    <span>
      {label} {amount.current} / {amount.max}
    </span>
  )
}

function valid(amount: Amount | null): amount is Amount {
  return (
    amount !== null &&
    amount.unit === 'durability' &&
    Number.isFinite(amount.current) &&
    Number.isFinite(amount.max) &&
    amount.max > 0 &&
    amount.current >= 0 &&
    amount.current <= amount.max
  )
}

// Build the component once, outside render. Only the readout changes.
export function statusWith(Display: React.ComponentType<DisplayProps>) {
  return function VehicleStatus({ title, amount, onInspect }: Props) {
    return (
      <article className="vehicle-status">
        <strong>{title}</strong>
        <div data-part="display">
          {valid(amount) ? <Display amount={amount} label="내구도" /> : <span>내구도 확인 불가</span>}
        </div>
        <button type="button" disabled={!onInspect} onClick={onInspect} aria-label={title + ' 상세'}>
          상세
        </button>
      </article>
    )
  }
}

export const VehicleStatus = statusWith(Gauge)
export const NumericStatus = statusWith(Fraction)
