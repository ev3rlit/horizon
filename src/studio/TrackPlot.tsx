import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { easingCode, readCurve, type TrackPreview } from '../engine/animation/curve'

const width = 320,
  height = 128
const format = (value: number) => String(Number(value.toPrecision(12)))

/** The worker has already resolved units and expressions. The foreground
 * only traces the resolved intervals and moves a cursor on that first pass. */
function geometry({ ticks, values, easing }: TrackPreview, min: number, max: number) {
  const span = max - min
  const x = (t: number) => (width * t) / ticks[ticks.length - 1]
  const y = (v: number) => {
    const fraction =
      min === max
        ? 0.5
        : Number.isFinite(span)
          ? (v - min) / span
          : (v / 2 - min / 2) / (max / 2 - min / 2)
    return height - 10 - (height - 20) * fraction
  }
  const points = ticks.map((time, i) => ({ x: x(time), y: y(values[i]) }))
  const commands = ['M0 ' + points[0].y]
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i]
    switch (easing[i - 1]) {
      case easingCode.hold:
        commands.push('H' + b.x + ' V' + b.y)
        break
      case easingCode.smoothStep: {
        const third = (b.x - a.x) / 3
        commands.push(
          'C' + (a.x + third) + ' ' + a.y + ' ' + (b.x - third) + ' ' + b.y + ' ' + b.x + ' ' + b.y,
        )
        break
      }
      default:
        commands.push('L' + b.x + ' ' + b.y)
    }
  }
  return { x, y, points, path: commands.join(' ') }
}
type Props = { preview: TrackPreview; min: number; max: number; unit: string }
export function TrackPlot({ preview, min, max, unit }: Props) {
  const { ticks } = preview
  const last = ticks[ticks.length - 1]
  const [tick, seek] = useState(() => Math.round(preview.position * 1e6))
  const { x, y, path, points } = useMemo(() => geometry(preview, min, max), [preview, min, max])
  const reading = readCurve(preview, tick)
  const current = format(tick / 1e6) + '초'
  const display = format(reading) + ' ' + unit
  const move = (left: boolean) => {
    const to = left ? ticks.findLast((t) => t < tick) : ticks.find((t) => t > tick)
    if (to !== undefined) seek(to)
  }
  return (
    <figure className="source-curve">
      <figcaption>
        <button type="button" aria-label="이전 키" disabled={tick <= 0} onClick={() => move(true)}>
          <ChevronLeft />
        </button>
        <output data-track-readout>
          {current} · {display}
        </output>
        <button type="button" aria-label="다음 키" disabled={tick >= last} onClick={() => move(false)}>
          <ChevronRight />
        </button>
      </figcaption>
      <div className="source-curve-chart">
        <svg
          role="img"
          aria-label="한 구간의 키프레임 곡선"
          viewBox={'0 0 ' + width + ' ' + height}
          preserveAspectRatio="none"
        >
          <path
            d="M0 10H320 M0 64H320 M0 118H320 M80 0V128 M160 0V128 M240 0V128"
            fill="none"
            stroke="#363f4b"
            strokeDasharray="3 4"
          />
          <path d={path + ' V128 H0 Z'} fill="#62cfbe" opacity=".1" />
          <path
            d={path}
            fill="none"
            stroke="#75dac9"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
          {points.length <= 64 &&
            points.map((p, i) => (
              <circle
                key={i}
                cx={p.x}
                cy={p.y}
                r="3.2"
                fill="#151920"
                stroke="#9de8dc"
                strokeWidth="1.5"
              />
            ))}
          <path d={'M' + x(tick) + ' 0V128'} stroke="#ffca87" strokeWidth="1.5" />
          <circle cx={x(tick)} cy={y(reading)} r="5" fill="#ffca87" stroke="#151920" strokeWidth="1.5" />
        </svg>
        <input
          type="range"
          aria-label="구간 탐색"
          aria-valuetext={current + ' · ' + display}
          min={0}
          max={last}
          step={1}
          value={tick}
          onChange={(e) => seek(e.currentTarget.valueAsNumber)}
          onKeyDown={(e) => {
            const direction =
              e.key === 'ArrowRight' || e.key === 'ArrowUp'
                ? 1
                : e.key === 'ArrowLeft' || e.key === 'ArrowDown'
                  ? -1
                  : 0
            if (!direction || e.shiftKey) return
            e.preventDefault()
            seek(Math.min(last, Math.max(0, tick + direction * Math.max(1, Math.round(last / 100)))))
          }}
        />
      </div>
      <div className="source-curve-axis" aria-hidden="true">
        <span>0초</span>
        <span>{format(last / 1e6)}초</span>
      </div>
    </figure>
  )
}
