import { useMemo } from 'react'
import { easingCode } from '../../../packages/engine/src/animation/curve'

export function fraction(v: number, min: number, max: number) {
  if (min === max) return 0.5
  const span = max - min
  return Number.isFinite(span) ? (v - min) / span : (v / 2 - min / 2) / (max / 2 - min / 2)
}
const width = 320,
  height = 128
export const format = (value: number) => String(Number(value.toPrecision(12)))

/** The worker has already resolved units and expressions. The foreground
 * only traces the resolved intervals and moves a cursor on that first pass. */
type Series = { ticks: readonly number[]; values: readonly number[]; easing?: readonly number[] }
function geometry({ ticks, values, easing }: Series, min: number, max: number) {
  const x = (t: number) => width * fraction(t, ticks[0], ticks[ticks.length - 1])
  const y = (v: number) => height - 10 - (height - 20) * fraction(v, min, max)
  const points = ticks.map((time, i) => ({ x: x(time), y: y(values[i]) }))
  const commands = ['M0 ' + points[0].y]
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i]
    switch (easing?.[i - 1]) {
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

type Props = Series & { label: string; min: number; max: number; tick: number; reading: number }
export function SourceCurve({ label, ticks, values, easing, min, max, tick, reading }: Props) {
  const { x, y, path, points } = useMemo(
    () => geometry({ ticks, values, easing }, min, max),
    [ticks, values, easing, min, max],
  )
  return (
    <svg
      role="img"
      aria-label={label}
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
      <path d={path} fill="none" stroke="#75dac9" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      {points.length <= 64 &&
        points.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r="3.2" fill="#151920" stroke="#9de8dc" strokeWidth="1.5" />
        ))}
      <path d={'M' + x(tick) + ' 0V128'} stroke="#ffca87" strokeWidth="1.5" />
      <circle cx={x(tick)} cy={y(reading)} r="5" fill="#ffca87" stroke="#151920" strokeWidth="1.5" />
    </svg>
  )
}
