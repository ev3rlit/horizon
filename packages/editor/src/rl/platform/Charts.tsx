import { useMemo, useState } from 'react'
import { Activity, ChartLine, FileBox, type LucideIcon } from 'lucide-react'
import type { TrainingHistory } from './types'
import { episodeReturns, metricSeries, plotSamples } from './series'

const format = (v: number) => v.toLocaleString('ko', { maximumSignificantDigits: 5 })
type Point = { step: number; value: number; mean?: number }

function Plot({ data, title, large = false }: { data: Point[]; title: string; large?: boolean }) {
  const width = 344,
    height = large ? 152 : 56
  let low = Infinity,
    high = -Infinity
  for (const { value, mean } of data) {
    low = Math.min(value, mean ?? value, low)
    high = Math.max(value, mean ?? value, high)
  }
  const last = data.at(-1)!
  const x = (d: Point) =>
    4 + ((width - 8) * (d.step - data[0].step)) / Math.max(1, last.step - data[0].step)
  const y = (v: number) => (high === low ? height / 2 : 4 + ((height - 8) * (high - v)) / (high - low))
  const visible = plotSamples(data, width)
  const line = (mean = false) =>
    visible.map((d) => x(d).toFixed(2) + ',' + y(mean ? d.mean! : d.value).toFixed(2)).join(' ')
  return (
    <div className="rlm-plot">
      {large && (
        <div>
          <span>{format(high)}</span>
          <span>{format(low)}</span>
        </div>
      )}
      <svg
        aria-label={title}
        role="img"
        viewBox={'0 0 ' + width + ' ' + height}
        preserveAspectRatio="none"
      >
        {[0.02, 0.26, 0.5, 0.74, 0.98].map((t) => (
          <path key={t} stroke="#303a43" d={`M0 ${t * height}h${width}`} />
        ))}
        <polyline
          points={line()}
          fill="none"
          stroke={large ? '#7597c9' : 'var(--mint)'}
          strokeWidth="1.65"
        />
        {large && <polyline points={line(true)} fill="none" stroke="var(--mint)" strokeWidth="2.2" />}
        <circle r="3.25" fill="var(--mint)" cx={x(last)} cy={y(last.mean ?? last.value)} />
      </svg>
    </div>
  )
}

export function NoData({
  icon: Icon = Activity,
  children,
}: {
  icon?: LucideIcon
  children: React.ReactNode
}) {
  return (
    <div className="rl-prompt">
      <Icon />
      <span>{children}</span>
    </div>
  )
}

export function Returns({ history }: { history: TrainingHistory }) {
  const [size, setSize] = useState(10)
  const points = useMemo(() => episodeReturns(history.steps, size), [history.steps, size])
  const last = points.at(-1)
  if (!last)
    return (
      <NoData icon={ChartLine}>
        완료된 에피소드가 없습니다. 진행 중인 보상은 환경 관전에서 확인하세요.
      </NoData>
    )
  return (
    <div className="rlm-chart" data-testid="rl-returns" data-count={points.length}>
      <div className="rlm-stat">
        <div>
          <span>최근 리턴</span>
          <b>{format(last.value)}</b>
        </div>
        <div>
          <span>이동평균</span>
          <b>{format(last.mean)}</b>
        </div>
        <select
          aria-label="이동평균 구간"
          value={size}
          onChange={(e) => setSize(Number(e.target.value))}
        >
          {[5, 10, 25, 100].map((n) => (
            <option key={n} value={n}>
              최근 {n}회
            </option>
          ))}
        </select>
      </div>
      <Plot title="완료 에피소드 리턴과 이동평균" data={points} large />
      <div className="rlm-axis">
        <span>{points[0].step}</span>
        <span>환경 스텝</span>
        <span>{last.step}</span>
      </div>
      <div className="rlm-key">
        <span>에피소드 리턴</span>
        <span>이동평균 · {Math.min(points.length, size)}회</span>
      </div>
      <p>완료 {points.length.toLocaleString()}회 · 각 에피소드의 보상 합계</p>
    </div>
  )
}

const names: Record<string, string> = {
  'train/learning_rate': '학습률',
  'train/clip_fraction': '클리핑 비율',
  'train/explained_variance': '설명 분산',
  'train/policy_gradient_loss': '정책 손실',
  'train/value_loss': '가치 손실',
  'train/entropy_loss': '엔트로피 손실',
  'train/approx_kl': '근사 KL',
  'train/loss': '결합 손실',
  'update/ms': '갱신 시간 (ms)',
}
export function Metrics({ history }: { history: TrainingHistory }) {
  const [limit, show] = useState(24)
  const series = useMemo(() => metricSeries(history), [history])
  if (!series.length) return <NoData>학습기가 보고한 지표가 없습니다.</NoData>
  return (
    <div className="rlm-metrics" data-testid="rl-monitor-metrics">
      {series.slice(0, limit).map(([name, data]) => {
        const latest = data.at(-1)!
        return (
          <div key={name} title={name}>
            <span>{Object.hasOwn(names, name) ? names[name] : name}</span>
            <b>{format(latest.value)}</b>
            {data.length > 1 && <Plot title={name} data={data} />}
            <small>
              {latest.step} 스텝 · 표본 {data.length}개
            </small>
          </div>
        )
      })}
      {series.length > limit && (
        <button onClick={() => show(limit + 24)}>지표 더 보기 · {series.length - limit}개 남음</button>
      )}
    </div>
  )
}

export function Checkpoints({ history }: { history: TrainingHistory }) {
  const [limit, show] = useState(50)
  const points = history.checkpoints
  if (!points?.length) return <NoData icon={FileBox}>기록된 체크포인트가 없습니다.</NoData>
  return (
    <div className="rlm-checkpoints" data-testid="rl-checkpoints">
      {points.slice(0, limit).map(({ label, id, step }, i) => (
        <details key={i}>
          <summary>
            <span>{label ?? id}</span>
            <b>{step.toLocaleString()} 스텝</b>
          </summary>
          <code>{id}</code>
        </details>
      ))}
      {points.length > limit && (
        <button onClick={() => show(limit + 50)}>
          체크포인트 더 보기 · {points.length - limit}개 남음
        </button>
      )}
      <p>기록에 포함된 모델 식별자입니다. 모델 파일을 실행하지 않습니다.</p>
    </div>
  )
}
