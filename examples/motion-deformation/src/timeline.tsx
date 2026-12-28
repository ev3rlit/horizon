import { useState } from 'react'
import type { Hall } from './hall'
type Rows = Hall['snapshots']
const indicators: Record<string, string> = {
  step: '어깨 높이',
  body: '어깨 높이',
  reach: '손목 오차',
  twist: 'LBS · 반경',
  press: '눌림',
  drop: '시험 높이',
  wind: '천 / 줄 변위',
  bench: '속도',
}
function read(h: Rows, field: string) {
  return h.flatMap(({ tick, facts }) => {
    const n = parseFloat(String(facts[field]))
    return Number.isFinite(n) ? [{ tick, n }] : []
  })
}
// Time on both traces is measured from play start. Missing intervals stay blank.
export function Evidence({
  hall,
  baseline,
  seek,
}: {
  hall: Hall
  baseline: Rows
  seek: (tick: number) => void
}) {
  const [previous, freeze] = useState<Rows>([])
  const [field, pick] = useState('')
  const id = hall.focus
  const current = hall.snapshots.filter((s) => s.id === id)
  const source = previous.length ? previous : baseline
  const prior = source.filter((s) => s.id === id)
  const facts = current.at(-1)?.facts
  if (!facts) return null
  const fields = Object.keys(facts).filter((k) => Number.isFinite(parseFloat(String(facts[k]))))
  const selected = indicators[hall.items.get(id)!.device.id]
  const key = fields.includes(field) ? field : fields.includes(selected) ? selected : fields[0]
  if (!key) return null
  const a = read(current, key),
    b = read(prior, key)
  const nums = [...a, ...b].map((row) => row.n)
  const lo = Math.min(...nums),
    hi = Math.max(...nums)
  const path = (items: typeof a) => {
    let last = -10
    return items
      .map(({ tick, n }) => {
        const verb = tick - last === 1 ? 'L' : 'M'
        last = tick
        return (
          verb +
          Math.max(1, 218 - (hall.tick - tick) * 0.6).toFixed(1) +
          ' ' +
          (42 - 36 * ((n - lo) / (hi - lo || 1))).toFixed(1)
        )
      })
      .join(' ')
  }
  const reference = new Map(prior.map((row) => [row.tick, row.facts]))
  const delta = current.find(
    (s) =>
      reference.has(s.tick) &&
      Object.entries(s.facts).some(([k, v]) => reference.get(s.tick)?.[k] !== v),
  )
  const contact = current
    .filter((r, i) => i && r.facts['왼쪽 앞발'] !== current[i - 1].facts['왼쪽 앞발'])
    .at(-1)
  const start = hall.tick - 359
  return (
    <div className="motion-evidence">
      <div className="motion-caption">
        <select value={key} aria-label="측정 항목" onChange={(e) => pick(e.currentTarget.value)}>
          {fields.map((k) => (
            <option key={k} value={k}>
              {k === '천 / 줄 변위' ? '천 변위' : k}
            </option>
          ))}
        </select>
        <span>{String(facts[key]).split(' / ')[0]}</span>
      </div>
      <svg viewBox="0 0 220 52" role="img" aria-label="최근 6초 측정 추이">
        <path d="M1 6H219M1 24H219M1 42H219" stroke="#384449" />
        {hall.log
          .filter((x) => x.id === id && x.tick >= start)
          .map((x, i) => (
            <path key={i} d={'M' + (218 - (hall.tick - x.tick) * 0.6) + ' 45v5'} stroke="#b2d2dc" />
          ))}
        <path
          d={path(b.filter((r) => r.tick >= start && r.tick <= hall.tick))}
          stroke="#f3ad71"
          strokeWidth="1.4"
          fill="none"
        />
        <path d={path(a)} stroke="#8ad9c1" strokeWidth="1.7" fill="none" />
      </svg>
      <div className="motion-fact">
        <span>6초 · 60 Hz</span>
        <b>
          {lo} – {hi}
        </b>
      </div>
      {b.length > 0 && (
        <div className="motion-fact">
          <span>비교 구간 첫 변화</span>
          <b>{delta ? delta.tick + ' 틱' : '—'}</b>
        </div>
      )}
      {delta && <button onClick={() => seek(delta.tick)}>첫 변화로</button>}
      {contact && <button onClick={() => seek(contact.tick)}>발 상태 변화 · {contact.tick}</button>}
      <button onClick={() => freeze(previous.length ? [] : [...hall.snapshots])}>
        {previous.length ? '기준 해제' : '비교 기준 고정'}
      </button>
    </div>
  )
}
