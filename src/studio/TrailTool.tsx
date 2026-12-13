import { useState } from 'react'
import type { Studio } from './controller'
import type { Trail } from '../engine/trail'
import type { trailGuide } from '../engine/walk'

type Props = {
  s: Studio
  guide: ReturnType<typeof trailGuide>
  trail: Trail
  height: number
  mark: number
  select: (value: number) => void
  canMove: boolean
  visitSite: (x: number, z: number) => void
}

export function TrailTool({ s, guide, trail, height, mark, select, canMove, visitSite }: Props) {
  const [preference, faceBack] = useState(false)
  const reverse = s.engine.onTrail?.reverse ?? preference
  const { eye } = s.pose!
  const offset = s.engine.onTrail ?? guide.nearest(eye[0], eye[2])
  const visit = (metres: number, back = reverse) => {
    if (!s.loading && s.engine.placeOnTrail(metres, back, height)) s.invalidate()
  }
  return (
    <div className="trail-tool">
      <div className="trail-head">
        <strong>길 따라 보기</strong>
        <output>
          {offset.station.toFixed(1)} / {guide.length.toFixed(1)} m
        </output>
        <button
          type="button"
          aria-pressed={reverse}
          disabled={s.loading}
          onClick={() => {
            faceBack(!reverse)
            visit(offset.station, !reverse)
          }}
        >
          역방향
        </button>
      </div>
      <input
        type="range"
        aria-label="길 위 거리"
        min="0"
        max={guide.length}
        step="0.1"
        disabled={s.loading}
        value={offset.station}
        onChange={(e) => visit(e.target.valueAsNumber)}
      />
      <div className="trail-row">
        <button disabled={s.loading} onClick={() => visit(0)}>
          출발
        </button>
        <button disabled={s.loading} onClick={() => visit(offset.station)}>
          길 위로
        </button>
        <button disabled={s.loading} onClick={() => visit(guide.length)}>
          도착
        </button>
      </div>
      <details>
        <summary>길 제어점 이동</summary>
        <select aria-label="길 제어점" value={mark} onChange={(e) => select(+e.target.value)}>
          {trail.points.map(([a, b], i) => (
            <option key={i} value={i}>
              {i + 1}. X {Math.round(a)} · Z {Math.round(b)}
            </option>
          ))}
        </select>
        <div className="trail-row">
          <button disabled={s.loading} onClick={() => visitSite(...trail.points[mark])}>
            선택 지점으로
          </button>
          <button
            disabled={s.loading || !s.following || !canMove}
            onClick={() =>
              s.change((w) => {
                const track = w.terrain.elevation?.trail
                if (track) track.points[mark] = [eye[0], eye[2]]
              })
            }
          >
            카메라 위치에 맞추기
          </button>
        </div>
        <p>
          지도에서 목표 지점을 찍고 선택한 제어점을 옮길 수 있습니다. 지면과 풀, 바위가 함께 바뀝니다.
          저장된 카메라 키는 그대로입니다.
        </p>
      </details>
    </div>
  )
}
