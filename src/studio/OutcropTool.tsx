import { limits, maxOutcrops } from '../engine/limits'
import type { Outcrop } from '../engine/outcrop'
import { Numeric } from './Inspector'
import type { Studio } from './controller'

type Props = {
  s: Studio
  id?: string
  choose: (id: string) => void
  canMove: boolean
  visitSite: (x: number, z: number) => void
}

export function OutcropTool({ s, id, choose, canMove, visitSite }: Props) {
  const w = s.document!
  const rows = w.terrain.elevation?.outcrops ?? []
  const active = rows.find((f) => f.id === id) ?? rows[0]
  const lock = s.loading || !s.acceptsEdits
  const move = lock || !canMove || !s.following
  const position = (): [number, number] => [s.pose!.eye[0], s.pose!.eye[2]]
  function add() {
    const taken = new Set([...s.objects, ...rows, ...(w.bookmarks ?? [])].map((f) => f.id))
    let n = 1
    while (taken.has('crag-' + n)) n++
    const id = 'crag-' + n
    s.change((d) => {
      const e = d.terrain.elevation
      if (e?.sampling !== 'adaptive') return
      const entries = (e.outcrops ??= [])
      entries.push({ id, form: 'spine', center: position(), length: 30, width: 16, rise: 9, heading: 0 })
    })
    choose(id)
  }
  function edit(change: (f: Outcrop) => void) {
    s.change((d) => {
      const row = d.terrain.elevation?.outcrops?.find((f) => f.id === active.id)
      if (row) change(row)
    })
  }
  function remove() {
    s.change((d) => {
      const e = d.terrain.elevation
      if (!e?.outcrops) return
      e.outcrops = e.outcrops.filter((f) => f.id !== active.id)
      if (!e.outcrops.length) delete e.outcrops
    })
  }
  return (
    <details className="trail-tool outcrop-tool">
      <summary>
        암릉 배치 · {rows.length}/{maxOutcrops}
      </summary>
      <p>
        지도에서 지점을 찍은 뒤 그 자리에 암릉을 더합니다. 표면 높이와 주변 지형의 분할이 함께 바뀝니다.
      </p>
      <div className="trail-row">
        <button type="button" disabled={move || rows.length >= maxOutcrops} onClick={add}>
          여기에 암릉 추가
        </button>
        {active && (
          <button type="button" disabled={lock} onClick={() => visitSite(...active.center)}>
            선택한 암릉으로
          </button>
        )}
      </div>
      {active && (
        <fieldset disabled={lock} key={active.id}>
          <select aria-label="편집할 암릉" value={active.id} onChange={(e) => choose(e.target.value)}>
            {rows.map((f) => (
              <option key={f.id} value={f.id}>
                {f.id} · {f.rise} m
              </option>
            ))}
          </select>
          <div className="trail-row">
            <button type="button" disabled={move} onClick={() => edit((f) => (f.center = position()))}>
              여기로 이동
            </button>
            <button type="button" onClick={remove}>
              이 암릉 삭제
            </button>
          </div>
          <label>
            단면
            <select
              aria-label="암릉 단면"
              value={active.form}
              onChange={(e) => edit((f) => (f.form = e.target.value as Outcrop['form']))}
            >
              <option value="spine">갈라진 능선</option>
              <option value="mesa">평평한 암대</option>
            </select>
          </label>
          {(
            [
              ['rise', '암릉 높이', limits.outcropRise],
              ['length', '암릉 길이', limits.outcropLength],
              ['width', '암릉 폭', limits.outcropWidth],
              ['heading', '암릉 방위', limits.azimuth],
            ] as const
          ).map(([key, name, range]) => (
            <Numeric
              key={key}
              name={name}
              range={range}
              value={active[key]}
              unit={key === 'heading' ? '°' : 'm'}
              set={(v) => edit((f) => (f[key] = v))}
            />
          ))}
          <p>저장한 카메라 경로는 원래 좌표를 유지합니다. 길과 겹치면 경사와 시점 높이를 확인하세요.</p>
        </fieldset>
      )}
    </details>
  )
}
