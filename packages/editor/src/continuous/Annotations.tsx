import { useId, useState, type CSSProperties } from 'react'
import {
  Activity,
  ArrowUpRight,
  Check,
  Circle,
  Eye,
  EyeOff,
  MessageCircle,
  MessagesSquare,
  MousePointer2,
  Pencil,
  SquareDashed,
} from 'lucide-react'
import type { Feedback, ScreenPoint } from './workspace'
import type { SurfaceAnchor } from './surfaces'
import { DrawingMode, type DrawingSpace } from './DrawingMode'
import { isDrawing, type ProjectedInk, type SpatialInk } from './spatialInk'

export const tools = [
  ['select', '면 선택', MousePointer2, '#77e7c0'],
  ['pen', '펜', Pencil, '#ffda47'],
  ['arrow', '화살표', ArrowUpRight, '#ffda47'],
  ['ellipse', '원', Circle, '#ff5558'],
  ['region', '영역', SquareDashed, '#36c4ff'],
  ['comment', '댓글', MessageCircle, '#f2f4ff'],
  ['performance', '성능', Activity, '#ff474c'],
] as const
export type Tool = (typeof tools)[number][0]
export const colorOf = (kind: Tool) => tools.find((t) => t[0] === kind)![3]
export const labelOf = (kind: Tool) => tools.find((t) => t[0] === kind)![1]
export type SampleWindow = {
  fps: number
  frameMs: number
  stepMs: number
  frames: number
  steps: number
}
export type Shape = {
  kind: Tool
  color: string
  points: readonly ScreenPoint[]
  stats?: SampleWindow
  anchor?: SurfaceAnchor
  ink?: SpatialInk
}
export type Note = Feedback & Shape & { location: 'atrium' | 'passage' }

/** Sample the foreground browser loop and the actual duration of simulation work separately. */
export function frameMeter() {
  let last: number | undefined
  const samples: { delta: number; elapsed: number; steps: number }[] = []
  return {
    sample(stamp: number, elapsed: number, steps: number) {
      if (last !== undefined) {
        const delta = stamp - last
        if (delta > 0) {
          samples.push({ delta, elapsed, steps })
          if (samples.length > 60) samples.shift()
        }
      }
      last = stamp
    },
    reset() {
      last = undefined
      samples.length = 0
    },
    read(): SampleWindow | undefined {
      if (!samples.length) return
      const sum = samples.reduce((n, s) => n + s.delta, 0)
      const steps = samples.reduce((n, s) => n + s.steps, 0)
      const elapsed = samples.reduce((n, s) => n + s.elapsed, 0)
      if (!steps) return
      return {
        fps: (1000 * samples.length) / sum,
        frameMs: sum / samples.length,
        stepMs: elapsed / steps,
        frames: samples.length,
        steps,
      }
    },
  }
}

export function handleOf(shape: Shape): ScreenPoint {
  const [x, y] = shape.points[0],
    [u, v] = shape.points.at(-1)!
  return ['ellipse', 'region', 'performance'].includes(shape.kind)
    ? [Math.max(x, u), Math.min(y, v)]
    : [x, y]
}
export const positionOf = ([x, y]: ScreenPoint) => ({ left: x * 100 + '%', top: y * 100 + '%' })

function Trace({ shape, drawing }: { shape: Shape; drawing?: ProjectedInk }) {
  const id = useId()
  const { points, kind, color } = shape
  if (kind === 'comment' || kind === 'select') return null
  const pairs = points.map(([x, y]) => [x * 1280, y * 720])
  const [x, y] = pairs[0],
    [u, v] = pairs.at(-1)!
  const w = Math.abs(u - x),
    h = Math.abs(v - y)
  return (
    <svg
      className="ca-ink"
      viewBox="0 0 1280 720"
      aria-hidden="true"
      stroke={color}
      strokeWidth={kind === 'region' || kind === 'performance' ? 3 : 4}
      strokeLinejoin="round"
      strokeLinecap="round"
      fill="none"
    >
      {kind === 'arrow' && (
        <defs>
          <marker id={id} markerWidth="7" markerHeight="7" refX="5.5" refY="3.5" orient="auto">
            <path d="M1 1L5.5 3.5L1 6" stroke={color} strokeWidth="1.25" />
          </marker>
        </defs>
      )}
      {drawing ? (
        <path
          className="ca-spatial-ink"
          d={drawing.path}
          markerEnd={kind === 'arrow' && drawing.head ? 'url(#' + id + ')' : undefined}
          strokeDasharray={kind === 'region' ? '7 7' : undefined}
          fill={kind === 'region' && drawing.complete ? color : 'none'}
          fillOpacity={0.08}
        />
      ) : kind === 'ellipse' ? (
        <ellipse cx={(x + u) / 2} cy={(y + v) / 2} rx={w / 2} ry={h / 2} />
      ) : kind === 'region' || kind === 'performance' ? (
        <rect
          x={Math.min(x, u)}
          y={Math.min(y, v)}
          width={w}
          height={h}
          strokeDasharray="7 7"
          rx="3"
          fill={color}
          fillOpacity={0.08}
        />
      ) : (
        <polyline
          points={pairs.map((p) => p.join(',')).join(' ')}
          markerEnd={kind === 'arrow' ? 'url(#' + id + ')' : undefined}
        />
      )}
    </svg>
  )
}

export function Mark({
  shape,
  number,
  select,
  focused,
  projected,
  drawing,
}: {
  shape: Shape
  number?: string
  select?: () => void
  focused?: boolean
  projected?: ScreenPoint
  drawing?: ProjectedInk
}) {
  const { stats, kind, color } = shape
  const point = shape.ink ? drawing?.points[drawing.handle] : shape.anchor ? projected : handleOf(shape)
  if (!point) return null
  const style = { '--ink': color } as CSSProperties
  const label = number?.slice(1)
  const perf = kind === 'performance' && !!number
  return (
    <div
      className="ca-mark"
      style={style}
      data-shape={kind}
      data-feedback={number}
      data-space={shape.ink || shape.anchor ? 'space' : 'screen'}
      data-world={drawing && JSON.stringify(shape.ink?.samples[drawing.handle].world)}
      data-projected={drawing && JSON.stringify(drawing.points)}
      data-object={shape.anchor?.id}
      data-label={shape.anchor?.label}
      data-points={JSON.stringify(shape.points)}
      data-fps={stats?.fps}
    >
      <Trace shape={shape} drawing={drawing} />
      {!number && shape.anchor && (
        <span aria-hidden="true" className="ca-contact" style={positionOf(point)} />
      )}
      {number && (
        <div className="ca-anchor" style={positionOf(point)}>
          <button
            className="ca-pin"
            aria-current={focused}
            aria-label={label + '번 ' + labelOf(kind) + ' 의견 열기'}
            title={shape.anchor?.label}
            onClick={select}
          >
            {label}
          </button>
          {perf && (
            <button
              className={
                'ca-measure' + (point[0] > 0.66 ? ' left' : '') + (point[1] < 0.34 ? ' below' : '')
              }
              onClick={select}
              aria-label={label + '번 성능 기록'}
            >
              <b>성능</b>
              {stats ? (
                <span
                  title={
                    '브라우저 ' + stats.frames + '프레임 평균 · 시뮬레이션 ' + stats.steps + '스텝 평균'
                  }
                >
                  <strong>{stats.fps.toFixed(1)} FPS</strong>
                  <span>화면 간격 {stats.frameMs.toFixed(1)} ms</span>
                  <span>시뮬레이션 {stats.stepMs.toFixed(2)} ms</span>
                </span>
              ) : (
                <span>측정 대기</span>
              )}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

type BarProps = {
  mode: DrawingSpace
  changeMode: (mode: DrawingSpace) => void
  tool: Tool
  select: (t: Tool) => void
  color: string
  tint: (v: string) => void
  count: number
  visible: boolean
  toggle: () => void
  list: boolean
  show: () => void
}
export function AnnotationBar({
  mode,
  changeMode,
  tool,
  select,
  color,
  tint,
  count,
  visible,
  toggle,
  list,
  show,
}: BarProps) {
  const [palette, setPalette] = useState(false)
  return (
    <div className="ca-tools" role="toolbar" aria-label="화면에 표시">
      {isDrawing(tool) && (
        <DrawingMode
          mode={mode}
          change={(next) => {
            setPalette(false)
            changeMode(next)
          }}
        />
      )}
      {tools.map(([id, name, Icon], i) => (
        <button
          key={id}
          type="button"
          aria-label={name}
          data-hint={name + '  ' + (i + 1)}
          aria-pressed={tool === id}
          onClick={() => {
            setPalette(false)
            select(id)
          }}
        >
          <Icon size={20} strokeWidth={1.85} />
        </button>
      ))}
      <div className="ca-palette">
        <button
          aria-label="표시 색상"
          aria-expanded={palette}
          data-hint="표시 색상"
          onClick={() => setPalette(!palette)}
        >
          <i style={{ background: color }} />
        </button>
        {palette && (
          <div
            onKeyDown={(e) => {
              if (e.key === 'Escape') setPalette(false)
            }}
          >
            {['#ffda47', '#ff5558', '#36c4ff', '#77e7c0', '#f2f4ff'].map((c, i) => (
              <button
                key={c}
                aria-label={['노랑', '빨강', '파랑', '민트', '흰색'][i]}
                style={{ background: c }}
                onClick={() => {
                  tint(c)
                  setPalette(false)
                }}
              >
                {color === c && <Check size={15} />}
              </button>
            ))}
          </div>
        )}
      </div>
      <span className="ca-divider" />
      <button
        aria-label={visible ? '표시 숨기기' : '표시 보이기'}
        data-hint={visible ? '표시 숨기기' : '표시 보이기'}
        onClick={toggle}
      >
        {visible ? <Eye /> : <EyeOff />}
      </button>
      <button aria-label="의견 목록" aria-expanded={list} data-hint="의견 목록" onClick={show}>
        <MessagesSquare />
        {count > 0 && <sup>{count}</sup>}
      </button>
    </div>
  )
}
