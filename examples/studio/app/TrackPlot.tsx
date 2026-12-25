import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { readCurve, type TrackPreview } from '../../../packages/engine/src/animation/curve'
import { format, SourceCurve } from './SourceCurve'

type Props = { preview: TrackPreview; min: number; max: number; unit: string }
export function TrackPlot({ preview, min, max, unit }: Props) {
  const { ticks } = preview
  const last = ticks[ticks.length - 1]
  const [tick, seek] = useState(() => Math.round(preview.position * 1e6))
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
        <SourceCurve
          label="한 구간의 키프레임 곡선"
          {...preview}
          min={min}
          max={max}
          tick={tick}
          reading={reading}
        />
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
