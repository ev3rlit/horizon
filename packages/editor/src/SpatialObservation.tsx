import { useEffect, useMemo, useState } from 'react'
import {
  spatialProjection,
  spectrumView,
  vectorView,
  contourView,
  type Surface,
  type View,
} from './spatial-projection'

const options = {
  none: '없음',
  error: '오차 지도',
  vector: '기울기 벡터',
  contour: '등고선',
  compare: '집단 비교',
  spectrum: '전력 스펙트럼',
} as const
type Mode = keyof typeof options
const colors = ['#378595', '#c47633', '#a04478']
function ExtraPlot({
  view,
  mode,
  select,
  allowed,
}: {
  view: View
  mode: Mode
  select: (region: View['region']) => void
  allowed: () => boolean
}) {
  const [target, setTarget] = useState(0.5)
  const [[x, y], [u, v]] = view.region
  const width = u - x,
    height = v - y
  const unit = view.descriptor.context.v.context.axisUnit
  const chart = {
    width: '100%',
    height: 144,
    viewBox: `0 0 ${width} ${height}`,
    'aria-label': options[mode],
  }
  const stamp = {
    'data-generation': view.generation,
    'data-region': view.region.flat().join(','),
    'data-projection': mode,
  }
  const data = useMemo(
    () =>
      mode === 'vector'
        ? ({ kind: mode, ...vectorView(view) } as const)
        : mode === 'contour'
          ? ({ kind: mode, levels: contourView(view) } as const)
          : mode === 'spectrum'
            ? ({ kind: mode, ...spectrumView(view) } as const)
            : null,
    [mode, view],
  )
  if (mode === 'none') return null
  if (mode === 'compare') {
    const { contrast } = view.descriptor.features
    return (
      <section {...stamp} aria-label={options[mode]}>
        {contrast.state === 'ok' && contrast.means && contrast.counts && contrast.cutM ? (
          <table style={{ width: '100%', fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>
            <caption>높이에 따른 {contrast.role} 비교</caption>
            <thead>
              <tr>
                <th>집단</th>
                <th>경계 (m)</th>
                <th>셀</th>
                <th>평균</th>
              </tr>
            </thead>
            <tbody>
              {contrast.means.map((mean, i) => (
                <tr key={i}>
                  <th>{i ? '높은 곳' : '낮은 곳'}</th>
                  <td>
                    {i ? '≥' : '≤'} {contrast.cutM![i].toFixed(3)}
                  </td>
                  <td>{contrast.counts![i]}</td>
                  <td>{mean.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <small>두 집단을 확정할 수 없습니다.</small>
        )}
        <small>
          목표 D {view.target} · 관측 D {contrast.value?.toFixed(3) ?? '보류'} · 오차{' '}
          {view.delta?.toFixed(3) ?? '보류'}
        </small>
      </section>
    )
  }
  if (mode === 'error')
    return (
      <section {...stamp} aria-label={options[mode]}>
        <label>
          셀 목표 {target.toFixed(2)}{' '}
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={target}
            aria-label="셀 목표"
            onChange={(e) => {
              if (allowed()) setTarget(e.currentTarget.valueAsNumber)
            }}
          />
        </label>
        <svg {...chart}>
          {view.map.map((value, i) => {
            if (value === null) return null
            const delta = value - target
            return (
              <rect
                key={i}
                x={i % width}
                y={Math.floor(i / width)}
                width={1}
                height={1}
                fill={`hsl(${delta < 0 ? 206 : 15} 74% ${97 - Math.min(1, Math.abs(delta)) * 60}%)`}
                data-delta={delta}
              >
                <title>
                  {x + (i % width)}, {y + Math.floor(i / width)} · {value.toFixed(3)} −{' '}
                  {target.toFixed(2)} = {delta.toFixed(3)}
                </title>
              </rect>
            )
          })}
        </svg>
        <small>관측값 − 셀 목표 · 파랑은 부족, 주황은 초과</small>
      </section>
    )
  if (data?.kind === 'vector')
    return (
      <section {...stamp} aria-label={options[mode]}>
        <svg {...chart}>
          {data.arrows.map(({ i, dx, dy, magnitude }) => (
            <path
              key={i}
              data-dx={dx}
              data-dy={dy}
              d="M-.41 0H.4M.1 -.23L.4 0L.1 .23"
              stroke="currentColor"
              fill="none"
              strokeWidth=".085"
              strokeLinecap="round"
              transform={`translate(${(i % width) + 0.5} ${Math.floor(i / width) + 0.5}) rotate(${(Math.atan2(dy, dx) * 180) / Math.PI}) scale(${magnitude / data.max})`}
            >
              <title>
                {dx.toPrecision(3)}, {dy.toPrecision(3)} / {unit}
              </title>
            </path>
          ))}
        </svg>
        <small>
          중앙 차분 · 최대 {data.max.toPrecision(3)} / {unit} · 양쪽 이웃이 있는 셀
        </small>
      </section>
    )
  if (data?.kind === 'contour')
    return (
      <section {...stamp} aria-label={options[mode]}>
        <svg {...chart}>
          {data.levels.map(({ level, path, segments }, i) =>
            !segments ? null : (
              <path
                key={level}
                d={path}
                stroke={colors[i]}
                fill="none"
                strokeWidth=".14"
                data-level={level}
                data-segments={segments}
              >
                <title>
                  관측값 {level} · 경계 {segments}개
                </title>
              </path>
            ),
          )}
        </svg>
        <small>
          셀 경계{' '}
          {data.levels.map(({ level, segments }, i) => (
            <span key={level} style={{ color: colors[i] }}>
              　{level} ({segments})
            </span>
          ))}
        </small>
      </section>
    )
  if (data?.kind !== 'spectrum') return null
  if (data.state === 'need')
    return (
      <section {...stamp} aria-label={options[mode]}>
        <p role="status">
          {data.reason === 'size'
            ? `${width} × ${height} 영역은 FFT를 지원하지 않습니다. 두 변의 길이가 각각 2의 거듭제곱이어야 합니다.`
            : data.reason === 'mask'
              ? 'FFT에는 모든 셀이 유효한 영역이 필요합니다.'
              : 'FFT에는 동일한 셀 가중치가 필요합니다.'}
        </p>
        {data.reason === 'size' && (
          <button type="button" onClick={() => select(data.crop)}>
            왼쪽 위 {data.w} × {data.h} 선택
          </button>
        )}
      </section>
    )
  return (
    <section {...stamp} aria-label={options[mode]}>
      <svg {...chart}>
        {Array.from(data.power, (power, i) => {
          const x = ((i % width) + Math.floor(width / 2)) % width
          const y = (Math.floor(i / width) + Math.floor(height / 2)) % height
          return (
            <rect
              key={i}
              x={x}
              y={y}
              width={1}
              height={1}
              data-power={power}
              fill={`hsl(178 60% ${10 + (data.max ? 80 * Math.sqrt(power / data.max) : 0)}%)`}
            >
              <title>전력 {power.toPrecision(4)}</title>
            </rect>
          )
        })}
      </svg>
      <small>
        평균 제거 · 총 전력 {data.variance.toPrecision(4)} ·{' '}
        {data.peaks.length
          ? `최대 주파수 (${data.peaks[0].map((v) => v.toPrecision(3)).join(', ')}) / ${unit} · 동률 ${data.peaks.length}개`
          : '변화 없음'}
      </small>
    </section>
  )
}

function Plots({ view }: { view: View }) {
  const { contrast, histogram, graph } = view.descriptor.features
  const [[x, y], [end, bottom]] = view.region
  const w = end - x,
    h = bottom - y
  const bins = histogram.distribution ?? []
  const max = Math.max(...bins, 1)
  const network = graph.details as
    { vertices: number[]; edges: { from: number; to: number }[] } | undefined
  const stamp = { 'data-generation': view.generation, 'data-region': view.region.flat().join(',') }
  const plots = { width: '100%', height: 90 }
  return (
    <div>
      <output {...stamp} aria-label="높이별 차이">
        {contrast.role} · D {contrast.value?.toFixed(6) ?? contrast.reason ?? contrast.state} · 목표{' '}
        {view.target} · 오차 {view.delta?.toFixed(6) ?? '보류'} · {contrast.n}셀
      </output>
      <svg {...stamp} aria-label="관측값 지도" {...plots} viewBox={`0 0 ${w} ${h}`}>
        {view.map.map((value, i) =>
          value === null ? null : (
            <rect
              key={i}
              x={i % w}
              y={Math.floor(i / w)}
              width={1}
              height={1}
              fill={`hsl(178 55% ${10 + value * 80}%)`}
            />
          ),
        )}
      </svg>
      <svg {...stamp} aria-label="관측값 분포" {...plots} viewBox="0 0 64 32">
        {bins.map((n, i) => (
          <rect
            key={i}
            x={i * 4}
            y={32 - (32 * n) / max}
            width={3.6}
            height={(32 * n) / max}
            fill="currentColor"
          >
            <title>
              {i / 16}–{(i + 1) / 16} · {n}
            </title>
          </rect>
        ))}
      </svg>
      <svg {...stamp} aria-label="연결 그래프" {...plots} viewBox={`0 0 ${w} ${h}`}>
        {network?.edges.map(({ from: a, to: b }, i) => (
          <line
            key={i}
            x1={(a % w) + 0.5}
            y1={Math.floor(a / w) + 0.5}
            x2={(b % w) + 0.5}
            y2={Math.floor(b / w) + 0.5}
            stroke="currentColor"
            strokeWidth=".2"
          />
        ))}
        {network?.vertices.map((i) => (
          <circle key={i} cx={(i % w) + 0.5} cy={Math.floor(i / w) + 0.5} r=".36" fill="#dd9148" />
        ))}
      </svg>
      <small>
        관측값 0.5 이상 ·{' '}
        {network
          ? `정점 ${network.vertices.length} · 가지 ${graph.value}`
          : (graph.reason ?? graph.state)}
      </small>
    </div>
  )
}
export function SpatialObservation({
  surface,
  settle,
  onPublish,
}: {
  surface: Surface
  settle?: (generation: number) => Promise<void>
  onPublish?: (view: View) => void
}) {
  const [view, show] = useState<View | null>(null)
  const [error, report] = useState('')
  const [mode, change] = useState<Mode>('none')
  const projection = useMemo(
    () =>
      spatialProjection(
        surface,
        (frame) => {
          show(frame)
          if (frame) onPublish?.(frame)
        },
        settle,
      ),
    [surface, onPublish, settle],
  )
  useEffect(() => {
    const timer = setInterval(() => {
      try {
        projection.detail()
      } catch {
        report('상세 조회 권한 없음')
        clearInterval(timer)
      }
    }, 100)
    return () => {
      clearInterval(timer)
      projection.invalidate()
    }
  }, [projection])
  const [w, h] = surface.h.context.shape
  function allowed() {
    try {
      return !!view && projection.detail() === view
    } catch {
      report('상세 조회 권한 없음')
      return false
    }
  }
  function selectRegion(region: View['region']) {
    report('')
    projection.select(region).catch((e) => report(String(e)))
  }
  function select(width: number) {
    selectRegion([
      [0, 0],
      [width, h],
    ])
  }
  return (
    <details
      onToggle={(e) => {
        if (!e.currentTarget.open) projection.invalidate()
      }}
    >
      <summary>공간 분석</summary>
      <button type="button" onClick={() => select(w)}>
        전체
      </button>
      <button type="button" disabled={w < 2} onClick={() => select(Math.floor(w / 2))}>
        서쪽 절반
      </button>
      {error && <p role="alert">{error}</p>}
      {view && !error && (
        <>
          <Plots view={view} />
          <label
            style={{ display: 'flex', alignItems: 'center', gap: 8, marginBlock: 10, flexWrap: 'wrap' }}
          >
            추가 보기
            <select
              aria-label="추가 보기"
              value={mode}
              onChange={(e) => {
                if (allowed()) change(e.currentTarget.value as Mode)
              }}
            >
              {Object.entries(options).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <ExtraPlot mode={mode} view={view} select={selectRegion} allowed={allowed} />
        </>
      )}
    </details>
  )
}
