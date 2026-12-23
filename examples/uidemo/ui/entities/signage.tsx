import { ChevronsRight, HeartPulse, Swords, TrainFront } from 'lucide-react'

export type DepartureProps = Readonly<{
  name: string
  number: string
  cleared: number
  total: number
  english: boolean
}>
export type StatsProps = Readonly<{
  level: number
  limit: number
  attack: number
  hp: number
  english: boolean
}>
const pad = (n: number) => String(n).padStart(2, '0')

export function Ticket({ name, number, cleared, total, english }: DepartureProps) {
  const finished = cleared === total
  return (
    <>
      <span className="route-strip">
        <span className="rail-code">{finished ? 'ALL CLEAR' : 'NEXT STOP'}</span>
        <b>{number}</b>
        {name}
        <span className="track" aria-label={cleared + ' / ' + total}>
          {Array.from({ length: total }, (_, id) => (
            <i key={id} className={id < cleared ? 'passed' : id === cleared ? 'next' : ''} />
          ))}
        </span>
      </span>
      <span className="boarding">
        <strong>{english ? 'Depart' : '출격'}</strong>
        <span className="rail-code">{english ? '출격' : 'DISPATCH'}</span>
        <ChevronsRight />
      </span>
    </>
  )
}
export function Readings({ level, limit, attack, hp, english }: StatsProps) {
  return (
    <div className="readings">
      <div className="grade">
        <span className="rail-code">LV</span>
        <b>{pad(level)}</b>
        <span>/ {pad(limit)}</span>
        <meter min="0" max={limit} value={level} aria-label="레벨" />
      </div>
      <dl>
        <div>
          <dt>
            <Swords />
            {english ? 'ATK' : '공격력'}
          </dt>
          <dd>{attack}</dd>
        </div>
        <div>
          <dt>
            <HeartPulse />
            {english ? 'HP' : '체력'}
          </dt>
          <dd>{hp}</dd>
        </div>
      </dl>
    </div>
  )
}

// Alternative renderers only need display values. The caller owns the button and its action.
export function DeparturesBoard({ name, number, cleared, total, english }: DepartureProps) {
  return (
    <span className="departures-board flex items-center justify-between">
      <TrainFront />
      <span className="flex flex-col gap-1">
        <span className="rail-code">
          {cleared === total ? 'ALL CLEAR' : number} · {name}
        </span>
        <strong>{english ? 'Depart' : '출격'}</strong>
      </span>
      <span className="ml-auto rail-code">
        {pad(cleared)}/{pad(total)}
      </span>
      <ChevronsRight />
    </span>
  )
}

export function StatStrip({ level, limit, attack, hp, english }: StatsProps) {
  return (
    <dl className="stat-strip grid grid-cols-3 gap-px text-center">
      <div>
        <dt>LEVEL</dt>
        <dd>
          {pad(level)}
          <span> / {pad(limit)}</span>
        </dd>
      </div>
      <div>
        <dt>{english ? 'ATK' : '공격력'}</dt>
        <dd>{attack}</dd>
      </div>
      <div>
        <dt>{english ? 'HP' : '체력'}</dt>
        <dd>{hp}</dd>
      </div>
    </dl>
  )
}
