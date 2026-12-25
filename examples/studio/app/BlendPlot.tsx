import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { readProfile, type BlendPreview } from '../../../packages/engine/src/animation/profile'
import { blendWithin } from '../../../packages/engine/src/interval'
import type { Unit } from '../../../packages/engine/src/units'
import { SourceCurve, format, fraction } from './SourceCurve'

type Props = { preview: BlendPreview; unitLabel: (unit: Unit) => string }

/** Scrubbing and selecting a channel never send another worker request. */
export function BlendPlot({ preview, unitLabel }: Props) {
  const { stops, channels } = preview
  const first = stops[0],
    last = stops[stops.length - 1]
  const [driver, seek] = useState(first)
  const [selected, select] = useState(0)
  const active = channels[selected]
  const pose = readProfile(preview, driver)
  const axis = (x: number) => format(x) + ' ' + unitLabel(preview.unit)
  const display = (i: number) => format(pose[i]) + ' ' + unitLabel(channels[i].unit)
  const text = axis(driver) + ' · ' + active.id + ' ' + display(selected)
  const ratio = fraction(driver, first, last)
  function move(left: boolean) {
    const to = left ? stops.findLast((x) => x < driver) : stops.find((x) => x > driver)
    if (to !== undefined) seek(to)
  }
  return (
    <>
      <figure className="source-curve">
        <figcaption>
          <button
            type="button"
            aria-label="이전 기준점"
            disabled={driver <= first}
            onClick={() => move(true)}
          >
            <ChevronLeft />
          </button>
          <output data-driver-value={driver}>{text}</output>
          <button
            type="button"
            aria-label="다음 기준점"
            disabled={driver >= last}
            onClick={() => move(false)}
          >
            <ChevronRight />
          </button>
        </figcaption>
        <div className="source-curve-chart">
          <SourceCurve
            label={active.id + ' 채널의 기준점별 값'}
            ticks={stops}
            values={active.values}
            min={Math.min(...active.values)}
            max={Math.max(...active.values)}
            tick={driver}
            reading={pose[selected]}
          />
          <input
            type="range"
            min={0}
            max={1}
            step="any"
            value={ratio}
            aria-label="기준점 사이 탐색"
            aria-valuetext={text}
            onChange={(e) => seek(blendWithin(first, last, e.currentTarget.valueAsNumber))}
            onKeyDown={(e) => {
              const direction =
                e.key === 'ArrowRight' || e.key === 'ArrowUp'
                  ? 1
                  : e.key === 'ArrowLeft' || e.key === 'ArrowDown'
                    ? -1
                    : 0
              if (e.key === 'Home' || e.key === 'End') {
                e.preventDefault()
                seek(e.key === 'Home' ? first : last)
              } else if (direction) {
                e.preventDefault()
                if (e.shiftKey) move(direction < 0)
                else seek(blendWithin(first, last, Math.max(0, Math.min(1, ratio + direction / 100))))
              }
            }}
          />
        </div>
        <div className="source-curve-axis" aria-hidden="true">
          <span>{axis(first)}</span>
          <span>{axis(last)}</span>
        </div>
      </figure>
      <div className="source-channel-list" role="group" aria-label="그래프에 표시할 채널">
        {channels.map(({ id }, i) => (
          <button
            key={id}
            type="button"
            aria-pressed={selected === i}
            onClick={() => select(i)}
            data-blended={id}
          >
            <span>{id}</span>
            <span>{display(i)}</span>
          </button>
        ))}
      </div>
    </>
  )
}
