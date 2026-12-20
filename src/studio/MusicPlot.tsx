import { LocateFixed } from 'lucide-react'
import type { MusicReview } from '../engine/review'
import { MediaRows, MediaTimeline, type MediaActions } from './MediaTimeline'

function* moments({ transitions }: MusicReview) {
  for (const [index, t] of transitions.entries()) {
    yield t.tick
    // The planned end of an interrupted fade is no longer an audible stop.
    if (t.tick + t.length <= (transitions[index + 1]?.tick ?? Infinity)) yield t.tick + t.length
  }
}

export function MusicPlot({ music, go, seek }: { music: MusicReview } & MediaActions) {
  const { stems, routes, outputs, transitions, frame } = music
  if (!frame) return null
  const current = transitions.findIndex((t) => t.output === frame.output)
  return (
    <>
      <dt>음악</dt>
      <dd>{music.id}</dd>
      <dt>대상 음원</dt>
      <dd>{frame.target}</dd>
      {transitions.length > 0 && (
        <>
          <dt>전환 진행률</dt>
          <dd>{Number((frame.progress * 100).toFixed(2))}%</dd>
          <dt className="source-packages media-section">
            기록된 출력 {outputs}건 · 전환 {transitions.length}건
          </dt>
          <dd className="source-packages">
            <MediaTimeline
              time={frame.time}
              duration={music.duration}
              stops={moments(music)}
              seek={seek}
            />
          </dd>
        </>
      )}
      {!transitions.length && outputs > 0 && (
        <>
          <dt>기록된 출력</dt>
          <dd>{outputs}건 · 전환 없음</dd>
        </>
      )}
      <MediaRows items={stems} current={stems.findIndex((s) => s.id === frame.target)} label="음원 게인">
        {(stem, i) => (
          <div className="music-gain" key={stem.id}>
            <button type="button" aria-label={stem.id + ' 음원 정의'} onClick={() => go(stem.source)}>
              {stem.id}
            </button>
            <div
              role="meter"
              aria-label={stem.id + ' 게인'}
              aria-valuemin={0}
              aria-valuemax={1}
              aria-valuenow={frame.gains[i]}
            >
              <div style={{ width: 100 * frame.gains[i] + '%' }} />
            </div>
            <strong>{frame.gains[i].toFixed(4)}</strong>
          </div>
        )}
      </MediaRows>
      <MediaRows items={transitions} current={current} label="전환 시점">
        {(t, i) => (
          <div
            key={t.output}
            className="media-event"
            data-mix-event
            aria-current={current === i ? 'time' : undefined}
          >
            <button type="button" aria-label={t.tick / 1e6 + '초로 이동'} onClick={() => seek(t.tick)}>
              {t.tick / 1e6}초
            </button>
            <button
              type="button"
              aria-label={'출력 ' + (t.output + 1) + ' 원문'}
              onClick={() => go(t.source)}
            >
              {t.route}
              <LocateFixed />
            </button>
          </div>
        )}
      </MediaRows>
      <MediaRows
        items={routes}
        current={routes.findIndex((r) => r.id === transitions[current]?.route)}
        label="전환 규칙"
      >
        {(route) => (
          <button
            type="button"
            className="media-route"
            key={route.id}
            aria-label={route.id + ' 전환 대상'}
            onClick={() => go(route.source)}
          >
            <b>
              {route.entity && route.entity + '.'}
              {route.id} → {route.target}
            </b>
            <strong>{route.duration}초</strong>
          </button>
        )}
      </MediaRows>
    </>
  )
}
