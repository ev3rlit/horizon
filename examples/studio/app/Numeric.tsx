import { useState } from 'react'
import type { Range } from '../../../packages/engine/src/limits'

export function Numeric({
  name,
  value,
  range,
  set,
  unit = '',
  id,
}: {
  name: string
  value: number
  range: Range
  set: (v: number) => void
  unit?: string
  id?: string
}) {
  const [text, edit] = useState<string>()
  const { min, max, whole } = range
  return (
    <label className="numeric">
      <span>{name}</span>
      <input
        id={id}
        type="number"
        required
        aria-label={name}
        {...{ min, max }}
        step={whole ? 1 : 'any'}
        value={text ?? Number(value.toFixed(5))}
        onChange={(e) => edit(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={(e) => {
          const node = e.target
          if (text !== undefined && node.validity.valid) set(node.valueAsNumber)
          edit(undefined)
        }}
        onKeyDown={(e) => {
          if (e.code === 'Enter' || e.code === 'NumpadEnter') {
            e.preventDefault()
            if (e.currentTarget.reportValidity()) e.currentTarget.blur()
          } else if (e.code === 'Escape') {
            e.currentTarget.value = String(value)
            e.currentTarget.blur()
          }
        }}
      />
      {unit && <small>{unit}</small>}
    </label>
  )
}
