import { Box, Monitor } from 'lucide-react'
import './drawing-mode.css'

export type DrawingSpace = 'screen' | 'space'

const options = [
  ['screen', '화면 고정', Monitor],
  ['space', '공간 고정', Box],
] as const

export function DrawingMode({
  mode = 'screen',
  change,
}: {
  mode: DrawingSpace
  change: (mode: DrawingSpace) => void
}) {
  return (
    <div className="ca-drawing-mode" role="group" aria-label="그리기 고정 방식">
      {options.map(([value, label, Icon]) => (
        <button
          key={value}
          type="button"
          aria-label={label}
          aria-pressed={mode === value}
          onClick={() => change(value)}
        >
          <Icon aria-hidden="true" strokeWidth={1.8} />
          {label}
        </button>
      ))}
    </div>
  )
}
