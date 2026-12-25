import { useId, useMemo } from 'react'
import type { ControllerReview } from '../../../packages/engine/src/review'
import { controllerPlane, type Spot } from './controller-plane'

type Movement = NonNullable<ControllerReview['movement']>
type Shape = ControllerReview['obstacles'][number]
type Props = {
  scene: ControllerReview
  route?: readonly Spot[]
  path?: Movement
  activeId?: string
  select: (position: Spot) => void
}

function shapePath(shape: Shape, map: ReturnType<typeof controllerPlane>) {
  const { screen, size } = map
  if (shape.kind === 'post') {
    const c = screen(shape.center),
      r = size(shape.radius)
    return `M${c.x - r} ${c.z}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`
  }
  const a = screen(shape.min),
    b = screen(shape.max)
  return `M${a.x} ${a.z}H${b.x}V${b.z}H${a.x}Z`
}

// Combine all fixed geometry into a few SVG paths. A large level should
// not require a separate DOM listener or element for every fixture.
export function ControllerMap({ scene, route, path, activeId, select }: Props) {
  const key = useId()
  // Reject a coordinate outside engine space in the worker, while
  // keeping the drawing finite during incomplete numeric edits.
  const visible = route?.every((p) => Math.max(Math.abs(p.x), Math.abs(p.z)) <= 1e12) ? route : undefined
  const frame = useMemo(
    () => controllerPlane(scene, [...(visible ?? []), ...(path?.legs.map((leg) => leg.to) ?? [])]),
    [scene, path, visible],
  )
  const { screen, size, world, width, height } = frame
  const shapes = useMemo(() => {
    const enclosure: string[] = [],
      solid: string[] = []
    for (const obj of scene.obstacles) {
      const collection = obj.kind === 'enclosure' ? enclosure : solid
      collection.push(shapePath(obj, frame))
    }
    return { enclosure: enclosure.join(''), solid: solid.join('') }
  }, [scene, frame])
  const active = scene.obstacles.find((o) => o.id === activeId)
  const line = (p: Spot) => {
    const { x, z } = screen(p)
    return x + ',' + z
  }
  const sizeOfDisc = size(scene.radius.value)
  const from = visible && screen(visible[0]),
    to = visible && screen(visible[1])
  const last = path && screen(path.position)
  return (
    <svg
      className="course-map"
      viewBox={'0 0 ' + width + ' ' + height}
      role="img"
      aria-label="이동 평면도. 가로는 X, 세로는 Z입니다."
      onClick={(event) => {
        const inverse = event.currentTarget.getScreenCTM()?.inverse()
        if (!inverse) return
        const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse)
        select(world({ x: local.x, z: local.y }))
      }}
    >
      <defs>
        <pattern id={key} width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M 20 0 H 0 V 20" fill="none" stroke="#29343d" strokeWidth=".85" />
        </pattern>
      </defs>
      <rect width={width} height={height} fill={'url(#' + key + ')'} />
      <path d={shapes.enclosure} fill="none" stroke="#768c9f" strokeWidth="1.5" />
      <path d={shapes.solid} fill="#435260" stroke="#9fb0be" strokeWidth="1.4" strokeLinejoin="round" />
      {active && <path d={shapePath(active, frame)} stroke="#ffc68f" fill="none" strokeWidth="2.4" />}
      {route && from && to && (
        <>
          <polyline
            points={route.map(line).join(' ')}
            stroke="#becad3"
            strokeWidth="1.4"
            strokeDasharray="4 4"
            fill="none"
          />
          <circle cx={from.x} cy={from.z} r={sizeOfDisc} stroke="#70ddc5" fill="#80ead622" />
          <circle cx={from.x} cy={from.z} r="3.5" fill="#83e5cc" />
          <g transform={'translate(' + to.x + ' ' + to.z + ')'} stroke="#ffbf83" strokeWidth="2">
            <path d="M-4 -4L4 4M-4 4L4 -4" />
          </g>
        </>
      )}
      {path && last && (
        <>
          <polyline
            data-travel-line
            points={path.legs.flatMap((l) => [line(l.from), line(l.to)]).join(' ')}
            fill="none"
            stroke="#7ae0cc"
            strokeWidth="2.6"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <circle
            cx={last.x}
            cy={last.z}
            r={sizeOfDisc}
            fill="#70ddc53d"
            stroke="#7ae0cc"
            strokeWidth="1.5"
          />
          <circle cx={last.x} cy={last.z} r="3" stroke="#0b332d" fill="#c2fff6" />
          {path.legs.map(
            ({ hit }, i) =>
              hit && (
                <g key={i}>
                  <path
                    d={hit.contacts
                      .map(({ point }) => 'M' + line(hit.position) + 'L' + line(point))
                      .join('')}
                    stroke="#ffba73"
                    strokeWidth="2"
                  />
                  <circle
                    cx={screen(hit.position).x}
                    cy={screen(hit.position).z}
                    r="3.1"
                    fill="#ffba73"
                    stroke="#392b22"
                  />
                </g>
              ),
          )}
        </>
      )}
      <path stroke="#a5b5c5" fill="none" d="M8 19V8H19M16 5L19 8L16 11M5 16L8 19L11 16" />
      <text x="23" y="11">
        X
      </text>
      <text x="5" y="30">
        Z
      </text>
      <g transform="translate(8 190)">
        <path d="M0 -4 V0 H40 V-4" fill="none" stroke="#a5b5c5" />
        <text x="45" y="2">
          {Number(((frame.span * 40) / (width - 32)).toPrecision(3))} {scene.space.unit}
        </text>
      </g>
    </svg>
  )
}
