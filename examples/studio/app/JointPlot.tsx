import { Fragment, useMemo } from 'react'
import { LocateFixed } from 'lucide-react'
import type { ConstraintInspection } from '../../../packages/engine/src/review'
import type { JointPose } from '../../../packages/engine/src/animation'
import type { SourceSpan } from '../../../packages/engine/src/authoring'
import type { Quantity, Unit } from '../../../packages/engine/src/units'

const planes = [
  { label: '정면', u: 0, v: 1 },
  { label: '옆면', u: 2, v: 1 },
  { label: '윗면', u: 0, v: 2 },
] as const
const axes = ['x', 'y', 'z']
export type JointSelection = { joint?: string; plane?: number; driver?: Quantity }
type Bone = { id: string; parent: string | null }
type Props = {
  joints: readonly Bone[]
  posture: {
    pose: JointPose
    sources: readonly SourceSpan[]
    driver?: Quantity
    constraints?: ConstraintInspection[]
  }
  view: JointSelection
  change: (next: JointSelection) => void
  reveal: (target: SourceSpan) => void
  apply: (next: Quantity) => void
  unitLabel: (unit: Unit) => string
}

// Use a single scale for both axes. Halve very wide ranges before
// subtraction and center a fully collapsed view without dividing by zero.
type Point = readonly [number, number, number]
function project(
  joints: readonly Bone[],
  pose: JointPose,
  view: number,
  constraints: ConstraintInspection[] = [],
) {
  const { u, v } = planes[view]
  const positions = joints.map(({ id }) => pose.joints[id].position)
  for (const { contact } of constraints) if (contact) positions.push(contact.position, contact.goal)
  const x = positions.map((p) => p[u]),
    y = positions.map((p) => p[v])
  const left = Math.min(...x),
    bottom = Math.min(...y),
    right = Math.max(...x),
    top = Math.max(...y)
  const unit = Number.isFinite(Math.max(right - left, top - bottom)) ? 1 : 2
  const width = right / unit - left / unit,
    height = top / unit - bottom / unit
  const span = Math.max(width / 224, height / 172)
  // Subnormal extents can vanish in a pixels-per-unit expression.
  const scale = span || Math.max(width, height) || 1
  const screen = (p: Point) => ({
    x: 132 + (p[u] / unit - left / unit - width * 0.5) / scale,
    y: 106 - (p[v] / unit - bottom / unit - height * 0.5) / scale,
  })
  const points = new Map(joints.map(({ id }) => [id, screen(pose.joints[id].position)]))
  return { points, screen }
}

export function JointPlot({ joints, posture, view, change, apply, reveal, unitLabel }: Props) {
  const { pose, sources, driver, constraints } = posture
  const plane = view.plane ?? 0
  const { points, screen } = useMemo(
    () => project(joints, pose, plane, constraints),
    [joints, pose, plane, constraints],
  )
  const current = Math.max(
    0,
    joints.findIndex(({ id }) => id === view.joint),
  )
  const selected = joints[current]
  const { position, rotation } = pose.joints[selected.id]
  const focus = (i: number) => {
    change({ ...view, joint: joints[i].id })
    reveal(sources[i])
  }
  return (
    <figure className="joint-plot" data-joint-plot data-joint-driver={driver?.value}>
      <div className="joint-views" role="group" aria-label="관절 보기 방향">
        {planes.map(({ label }, i) => (
          <button key={label} aria-pressed={plane === i} onClick={() => change({ ...view, plane: i })}>
            {label}
          </button>
        ))}
      </div>
      <svg role="group" aria-label={planes[plane].label + ' 관절도'} viewBox="0 0 264 212">
        <path
          d="M12 53H252 M12 106H252 M12 159H252 M72 10V202 M132 10V202 M192 10V202"
          fill="none"
          stroke="#343d48"
          strokeDasharray="3 5"
        />
        <text x="10" y="19">
          {axes[planes[plane].v].toUpperCase()} ↑
        </text>
        <text x="232" y="201">
          {axes[planes[plane].u].toUpperCase()} →
        </text>
        {joints.map(({ id, parent }) => {
          if (parent === null) return null
          const child = points.get(id)!,
            from = points.get(parent)!
          return (
            <line
              key={id}
              data-bone={id}
              x1={from.x}
              y1={from.y}
              x2={child.x}
              y2={child.y}
              strokeWidth={selected.id === id ? 4 : 3}
              strokeLinecap="round"
              stroke={selected.id === id ? '#ffca87' : '#68baae'}
            />
          )
        })}
        {constraints?.map(({ tip, target, result, contact }) => {
          const from = points.get(tip)!,
            goal = contact ? screen(contact.goal) : points.get(target)!
          const support = contact && screen(contact.position)
          const { u, v } = planes[plane]
          const missed = result.status === 'clamped'
          return (
            <g
              key={result.index}
              pointerEvents="none"
              aria-hidden="true"
              fill="none"
              stroke={missed ? '#ffba73' : '#8bdccd'}
            >
              {support && contact && (
                <>
                  <line
                    data-contact-normal={result.index}
                    stroke="#b7bdff"
                    strokeWidth={1.8}
                    x1={support.x}
                    y1={support.y}
                    x2={support.x + 16 * contact.normal[u]}
                    y2={support.y - 16 * contact.normal[v]}
                  />
                  <line
                    x1={support.x}
                    y1={support.y}
                    x2={goal.x}
                    y2={goal.y}
                    stroke="#b7bdff"
                    strokeDasharray="2 3"
                  />
                  <line
                    x1={support.x - 12 * contact.normal[v]}
                    y1={support.y - 12 * contact.normal[u]}
                    x2={support.x + 12 * contact.normal[v]}
                    y2={support.y + 12 * contact.normal[u]}
                    stroke="#b7bdff"
                    strokeWidth={2}
                    strokeLinecap="round"
                  />
                  <circle
                    data-contact-point={result.index}
                    cx={support.x}
                    cy={support.y}
                    r={3}
                    fill="#b7bdff"
                    stroke="#151920"
                  />
                </>
              )}
              {missed && (
                <line
                  data-reach-gap
                  data-residual={result.residual}
                  x1={from.x}
                  y1={from.y}
                  x2={goal.x}
                  y2={goal.y}
                  strokeDasharray="3 4"
                  strokeWidth={1.8}
                />
              )}
              <circle data-reach-target={result.index} cx={goal.x} cy={goal.y} r={8} strokeWidth={1.4} />
            </g>
          )
        })}
        {joints.map(({ id }, i) => {
          const p = points.get(id)!
          const active = i === current
          return (
            <g
              key={id}
              role="button"
              aria-label={id + ' 관절'}
              aria-pressed={active}
              data-joint-node={id}
              tabIndex={active ? 0 : -1}
              transform={'translate(' + p.x + ' ' + p.y + ')'}
              onClick={() => focus(i)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  focus(i)
                }
              }}
            >
              <title>{id}</title>
              <circle r="8" fill="transparent" />
              <circle
                className="joint-dot"
                r={active ? 5.5 : 3.6}
                stroke="#151920"
                strokeWidth="1.5"
                fill={active ? '#ffca87' : '#acecde'}
              />
            </g>
          )
        })}
      </svg>
      <figcaption>
        <div className="joint-picker">
          <select
            aria-label="관절 선택"
            value={selected.id}
            onChange={(event) => change({ ...view, joint: event.target.value })}
          >
            {joints.map(({ id }) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
          <button
            aria-label="관절 원문으로 이동"
            title="관절 원문으로 이동"
            onClick={() => focus(current)}
          >
            <LocateFixed /> 원문
          </button>
        </div>
        <div className="joint-coordinates" aria-label={'관절 위치 (' + pose.space.unit + ')'}>
          {axes.map((axis, i) => (
            <div
              key={axis}
              data-axis={axis}
              data-value={position[i]}
              title={String(position[i]) + ' ' + pose.space.unit}
            >
              <b>{axis.toUpperCase()}</b>
              {Number(position[i].toPrecision(6))}
            </div>
          ))}
        </div>
        <details>
          <summary>회전 · 쿼터니언</summary>
          <div>
            {rotation
              .map((n, i) => ['x', 'y', 'z', 'w'][i] + ' ' + Number(n.toPrecision(7)))
              .join(' · ')}
          </div>
        </details>
        {constraints && (
          <div className="joint-targets" role="group" aria-label="도달 결과">
            {constraints.map(({ tip, target, result, source, contact }) => {
              const state =
                result.status === 'clamped'
                  ? Number(result.residual.toPrecision(5)) + ' ' + pose.space.unit + ' 남음'
                  : '도달'
              return (
                <Fragment key={result.index}>
                  <button
                    type="button"
                    data-constraint={result.index}
                    data-result={result.status}
                    aria-label={tip + '에서 ' + target + '까지 · ' + state + ' · 목표 원문으로 이동'}
                    title={tip + ' → ' + target + ' · ' + state + ' · 목표 원문으로 이동'}
                    onClick={() => {
                      change({ ...view, joint: tip })
                      reveal(source)
                    }}
                  >
                    <span>
                      {tip} → {target}
                      {contact ? ' 지면' : ''}
                    </span>
                    <strong>{state}</strong>
                    <LocateFixed aria-hidden="true" />
                  </button>
                  {contact && (
                    <button
                      type="button"
                      data-contact-info={result.index}
                      aria-label={tip + ' 지면 간격 원문으로 이동'}
                      title={tip + ' · 간격 선언으로 이동'}
                      onClick={() => {
                        change({ ...view, joint: tip })
                        reveal(contact.source)
                      }}
                    >
                      <span>
                        지면 {Number(contact.position[1].toPrecision(6))} {pose.space.unit}
                      </span>
                      <strong>
                        간격 {Number(contact.clearance.toPrecision(5))} {pose.space.unit}
                      </strong>
                      <LocateFixed aria-hidden="true" />
                    </button>
                  )}
                </Fragment>
              )
            })}
          </div>
        )}
        {driver && (
          <form
            className="joint-driver"
            onSubmit={(e) => {
              e.preventDefault()
              const input = e.currentTarget.elements.namedItem('driver') as HTMLInputElement
              if (input.reportValidity()) apply({ ...driver, value: input.valueAsNumber })
            }}
          >
            <label>
              혼합 입력 ({unitLabel(driver.unit)})
              <input name="driver" required type="number" step="any" defaultValue={driver.value} />
            </label>
            <button type="submit" aria-label="혼합값 적용">
              적용
            </button>
          </form>
        )}
      </figcaption>
    </figure>
  )
}
