import { useState, type ReactNode } from 'react'
import { Play } from 'lucide-react'
import { groups, type Control } from '../panels/controls'
import { Button } from './controls'
export type FieldProps = {
  row: Control
  value?: string | number | boolean
  disabled?: boolean
  change?: (value: string | boolean) => void
  invoke?: () => void
  submit?: () => void
  cancel?: () => void
}
type Widget = React.ComponentType<FieldProps>
const suffix = (unit?: string) => {
  if (!unit || unit === 'normalized' || unit === 'sRGB') return ''
  return unit === 'factor' ? '배' : ' ' + unit
}
const widgets: Partial<Record<Control['kind'], Widget>> = {
  button: ({ row, invoke, disabled }) => (
    <Button
      textOnly
      icon={Play}
      label={row.label}
      text={row.label}
      disabled={disabled || !invoke}
      onClick={invoke}
    />
  ),
  value: ({ row, value }) => (
    <div className="author-value">
      <span>{row.label}</span>
      <output aria-label={row.label}>
        {String(value ?? '—')}
        {suffix(row.unit)}
      </output>
    </div>
  ),
  progress: ({ row, value }) => {
    const max = row.max ?? 100,
      min = row.min ?? 0
    return (
      <label className="author-progress">
        <span>
          {row.label}
          <b>
            {value ?? '—'} / {max}
            {suffix(row.unit)}
          </b>
        </span>
        <progress
          aria-label={row.label}
          value={Math.max(0, Math.min(max - min, Number(value ?? min) - min))}
          max={max - min}
        />
      </label>
    )
  },
  select: ({ row, value, disabled, change }) => (
    <label className="author-field">
      <span>{row.label}</span>
      <select
        aria-label={row.label}
        disabled={disabled}
        value={String(value ?? '')}
        onChange={(e) => change?.(e.target.value)}
      >
        <option value="">선택</option>
        {row.options?.map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
    </label>
  ),
  toggle: ({ row, value, disabled, change }) => (
    <label className="author-field">
      <span>{row.label}</span>
      <input
        aria-label={row.label}
        type="checkbox"
        checked={value === true}
        disabled={disabled}
        onChange={(e) => change?.(e.target.checked)}
      />
    </label>
  ),
}
export function ControlField(props: FieldProps) {
  const { row, value, disabled, change, submit, cancel } = props
  const View = widgets[row.kind]
  if (View) return <View {...props} />
  return (
    <label className="author-field">
      <span>
        {row.label}
        {row.unit && (
          <small title={row.unit}>
            {row.unit === 'normalized' ? '0–1' : row.unit === 'factor' ? '배' : row.unit}
          </small>
        )}
      </span>
      <input
        aria-label={row.label}
        className="line-edit"
        type={row.kind === 'slider' ? 'range' : row.kind === 'text' ? 'text' : 'number'}
        value={String(value ?? '')}
        min={row.min}
        max={row.max}
        step={row.step ?? 'any'}
        disabled={disabled}
        onChange={(e) => change?.(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape' && cancel) {
            e.preventDefault()
            e.stopPropagation()
            cancel()
          }
          if (e.key === 'Enter' && submit) {
            e.preventDefault()
            submit()
          }
        }}
      />
      {row.kind === 'slider' && <output>{value}</output>}
    </label>
  )
}
type GridProps = {
  items: readonly Control[]
  render: (row: Control) => ReactNode
  group?: Control
}
export function ControlGrid({ items, render, group }: GridProps) {
  const [selected, select] = useState('')
  const children = items.filter((item) => item.parent === group?.id)
  const active = children.find((c) => c.id === selected) ?? children[0]
  const tabs = group?.kind === 'tabs'
  return (
    <div className={'author-grid author-' + (group?.kind ?? 'column')}>
      {group && <strong>{group.label}</strong>}
      {tabs && (
        <nav aria-label={group.label} className="author-tab-list">
          {children.map((item) => (
            <button
              type="button"
              key={item.id}
              aria-pressed={active === item}
              onClick={() => select(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>
      )}
      {children
        .filter((item) => !tabs || item === active)
        .map((row) => (
          <div
            key={row.id}
            data-control={row.id}
            style={{
              gridColumn:
                'span ' +
                (row.width ??
                  (group?.kind === 'row' ? Math.max(1, Math.floor(12 / children.length)) : 12)),
              minHeight: row.height,
            }}
          >
            {groups.has(row.kind) ? (
              <ControlGrid items={items} render={render} group={row} />
            ) : (
              render(row)
            )}
          </div>
        ))}
    </div>
  )
}
