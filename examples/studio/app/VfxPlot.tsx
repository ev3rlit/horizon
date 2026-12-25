import { LocateFixed } from 'lucide-react'
import { ticks } from '../../../packages/engine/src/chrono/ticks'
import type { VfxReview } from '../../../packages/engine/src/review'
import { MediaRows, MediaTimeline, type MediaActions } from './MediaTimeline'

const decimal = (n: number) => Number(n.toPrecision(4))
export function VfxPlot({
  vfx,
  time,
  go,
  seek,
  executionOrder,
  orderLayers,
}: {
  vfx: VfxReview
  time: number
  executionOrder: boolean
  orderLayers(execution: boolean): void
} & MediaActions) {
  const { id, layers, frame, bursts, peak, capacity, span, duration, order } = vfx
  if (!frame) return null
  const byId = new Map(layers.map((layer) => [layer.id, layer]))
  const rows = executionOrder ? order.map((id) => byId.get(id)!) : layers
  const active = new Set(frame.active.map((l) => l.id))
  const fired = new Set(frame.active.map((l) => l.burst))
  return (
    <>
      <dt>효과</dt>
      <dd>{id}</dd>
      <dt>활성 입자</dt>
      <dd>{frame.particles}개</dd>
      <dt>{peak === undefined ? '입자 슬롯' : '최대 동시 슬롯'}</dt>
      <dd>{peak ?? capacity}개</dd>
      <dt className="source-packages media-section">{bursts ? '기록 시각' : '방출 후 경과 시간'}</dt>
      <dd className="source-packages">
        <MediaTimeline time={time} duration={duration} window={vfx.window} seek={seek} />
      </dd>
      <MediaRows
        key={executionOrder ? 'execution' : 'draw'}
        items={rows}
        controls={
          <select
            aria-label="층 정렬"
            value={executionOrder ? 'execution' : 'draw'}
            onChange={(e) => orderLayers(e.target.value === 'execution')}
          >
            <option value="draw">그리기 순서</option>
            <option value="execution">실행 순서</option>
          </select>
        }
        current={rows.findIndex((l) => active.has(l.id))}
        label="방출 후 활성 구간"
      >
        {(layer, index) => (
          <button
            type="button"
            key={layer.id}
            className="vfx-layer"
            aria-label={layer.id + ' 층 정의'}
            data-layer-window={layer.id}
            data-start={layer.start}
            data-end={layer.end}
            onClick={() => go(layer.source)}
          >
            <b>
              {index + 1} · {layer.id}
            </b>
            <strong>
              {layer.start}–{layer.end}초
            </strong>
            <div aria-hidden="true">
              <i
                style={{
                  background: layer.color,
                  left: (100 * layer.start) / span + '%',
                  width: (100 * (layer.end - layer.start)) / span + '%',
                }}
              />
            </div>
            {!!layer.after.length && <small>{layer.after.join(' + ')} 종료 후</small>}
          </button>
        )}
      </MediaRows>
      {bursts && (
        <MediaRows items={bursts} current={bursts.findLastIndex((b) => b.at <= time)} label="방출 기록">
          {(b, i) => (
            <div className="media-event" key={i} aria-current={fired.has(i) ? 'time' : undefined}>
              <button
                type="button"
                aria-label={'방출 ' + (i + 1) + ' 시점으로 이동'}
                onClick={() => seek(ticks(b.at))}
              >
                {b.at}초
              </button>
              <button
                type="button"
                aria-label={'방출 ' + (i + 1) + ' 원문'}
                onClick={() => go(b.source)}
              >
                방출 {i + 1}
                <LocateFixed />
              </button>
            </div>
          )}
        </MediaRows>
      )}
      <MediaRows items={frame.active} label="현재 활성 층">
        {(layer, i) => (
          <div className="vfx-state" key={i} data-active-layer={layer.id} data-burst={layer.burst}>
            <b>
              {layer.burst !== undefined && '#' + (layer.burst + 1) + ' · '}
              {layer.id} × {layer.count}
            </b>
            <strong>{layer.age}초 경과</strong>
            <small>
              반경 {decimal(layer.radius)} m · 불투명도 {decimal(layer.opacity * 100)}%
            </small>
          </div>
        )}
      </MediaRows>
    </>
  )
}
