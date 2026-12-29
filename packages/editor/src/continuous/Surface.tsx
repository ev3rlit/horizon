import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type PointerEvent } from 'react'
import { openView, type DisplayInput, type Pick, type SurfaceProjection } from './scene'
import type { Frame, ScreenPoint } from './workspace'

import { Mark, colorOf, type Shape, type Tool } from './Annotations'
export type Selection = Pick & Shape & { line?: readonly ScreenPoint[] }
type Output = Awaited<ReturnType<typeof openView>>
function point(e: PointerEvent<HTMLCanvasElement>): ScreenPoint {
  const box = e.currentTarget.getBoundingClientRect()
  const clamp = (x: number) => Math.max(0, Math.min(1, x))
  return [clamp((e.clientX - box.left) / box.width), clamp((e.clientY - box.top) / box.height)]
}

export function Surface({
  host,
  scene,
  name,
  yaw,
  onYaw,
  picked,
  tool = 'select',
  color = colorOf(tool),
  children,
  tour,
  onProjection,
  onFrame,
}: {
  host: string
  scene: DisplayInput
  name: string
  yaw: number
  onYaw: (value: number) => void
  picked?: (v: Selection) => void
  tool?: Tool
  color?: string
  children?: ReactNode
  tour?: { look: (dx: number, dy: number) => void; zoom: (delta: number) => void }
  onProjection?: (view: SurfaceProjection) => void
  onFrame?: (f: Frame) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const pan = useRef<{ pointer: number; x: number; y: number; distance: number } | null>(null)
  const [output, setOutput] = useState<Output>()
  const [fault, setFault] = useState('')
  const [generation, reload] = useState(0)
  const [line, draw] = useState<Shape>()
  const gesture = useRef<{
    pointer: number
    hit: Pick
    kind: Tool
    color: string
    points: ScreenPoint[]
  } | null>(null)
  function extend(event: PointerEvent<HTMLCanvasElement>) {
    const mark = gesture.current
    if (!mark || mark.pointer !== event.pointerId || mark.kind === 'select' || mark.kind === 'comment')
      return
    const v = point(event)
    const last = mark.points.at(-1)!
    if (v[0] === last[0] && v[1] === last[1]) return
    if ((mark.kind === 'pen' || mark.kind === 'arrow') && mark.points.length < 2048) mark.points.push(v)
    else mark.points[mark.points.length > 1 ? mark.points.length - 1 : 1] = v
    draw({ kind: mark.kind, color: mark.color, points: mark.points.slice() })
  }
  const [presented, present] = useState<Frame>()
  const { branch, revision, east, west, light, material, tree, cart, wing, overview } = scene
  useEffect(() => {
    let closed = false,
      renderer: Output | undefined
    const forceWebGL = new URLSearchParams(location.search).has('gl')
    void openView(canvas.current!, host, name, branch, forceWebGL)
      .then((o) => {
        if (closed) o.close()
        else {
          renderer = o
          setOutput(o)
        }
      })
      .catch((e) => {
        if (!closed) setFault(String(e))
      })
    const visible = () => {
      if (!document.hidden) reload((i) => i + 1)
    }
    const cancel = () => {
      gesture.current = null
      pan.current = null
      draw(undefined)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel()
    }
    window.addEventListener('keydown', key)
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('blur', cancel)
    return () => {
      closed = true
      renderer?.close()
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', key)
    }
  }, [host, name, branch])
  useLayoutEffect(() => {
    if (!output) return
    let cancelled = false
    void output
      .draw(
        { ...scene, yaw },
        (f) => {
          if (!cancelled) {
            setFault('')
            present(f)
            onFrame?.(f)
          }
        },
        onProjection,
      )
      .catch((e) => {
        if (!cancelled) setFault(String(e))
      })
    return () => {
      cancelled = true
    }
  }, [
    generation,
    output,
    onProjection,
    yaw,
    branch,
    revision,
    east,
    west,
    scene.common,
    scene.pose,
    light,
    material,
    tree,
    wing,
    overview,
    scene.centerX,
    scene.finish,
    cart?.x,
    cart?.y,
    cart?.z,
    branch === 'T' || branch === 'K' ? scene.tick : undefined,
  ])

  return (
    <div className="ca-view">
      <header>
        <strong>{name}</strong>
        <span>
          {wing === 'east' ? '동관' : '서관'} · {scene[wing] / 1000} m
        </span>
        <button onClick={() => onYaw(yaw === 0 ? 32 : 0)} aria-label={name + ' 시점 변경'}>
          {yaw ? '정면' : '사선'}
        </button>
      </header>
      <div className="ca-stage">
        <canvas
          ref={canvas}
          width={1280}
          height={720}
          aria-label={name}
          data-branch={branch}
          data-tool={tool}
          onContextMenu={(e) => {
            if (tour) e.preventDefault()
          }}
          onWheel={(e) => {
            if (tour) tour.zoom(e.deltaY)
          }}
          onPointerDown={(e) => {
            if (tour && e.isPrimary && (e.button === 2 || (e.button === 0 && tool === 'select'))) {
              e.preventDefault()
              e.currentTarget.setPointerCapture(e.pointerId)
              pan.current = {
                pointer: e.pointerId,
                x: e.clientX,
                y: e.clientY,
                distance: e.button === 2 ? 10 : 0,
              }
              return
            }
            if (!picked || !e.isPrimary || e.button !== 0) return
            const origin = point(e)
            const hit = output?.pick(...origin, revision, tool === 'select')
            if (!hit) return
            e.preventDefault()
            e.currentTarget.setPointerCapture(e.pointerId)
            gesture.current = { pointer: e.pointerId, hit, kind: tool, color, points: [origin] }
          }}
          onPointerMove={(e) => {
            const p = pan.current
            if (!p || p.pointer !== e.pointerId) {
              extend(e)
              return
            }
            const dx = e.clientX - p.x,
              dy = e.clientY - p.y
            p.x = e.clientX
            p.y = e.clientY
            p.distance += Math.hypot(dx, dy)
            if (p.distance > 3) tour?.look(dx, dy)
          }}
          onPointerUp={(e) => {
            const p = pan.current
            if (p?.pointer === e.pointerId) {
              pan.current = null
              if (p.distance <= 3) {
                const xy = point(e)
                const hit = output?.pick(...xy, revision)
                if (hit) picked?.({ ...hit, kind: 'select', color, points: [xy] })
              }
              return
            }
            const start = gesture.current
            if (start?.pointer !== e.pointerId) return
            extend(e)
            gesture.current = null
            draw(undefined)
            if (!output?.accepts(start.hit.frame, revision)) return
            const { kind, points, hit } = start
            if (kind === 'select' || kind === 'comment') {
              picked?.({
                frame: hit.frame,
                choices: kind === 'select' ? hit.choices : [],
                kind,
                color,
                points,
              })
              return
            }
            if (points.length < 2) return
            picked?.({ frame: hit.frame, choices: [], kind, color, points, line: points })
          }}
          onLostPointerCapture={() => {
            pan.current = null
            gesture.current = null
            draw(undefined)
          }}
        />
        {children}
        {line && <Mark shape={line} />}
        {fault && <span role="alert">{fault}</span>}
      </div>
      <footer>
        {presented
          ? '표시 r' + presented.revision + ' · ' + canvas.current?.dataset.backend
          : '표시 확인 중'}
        <span>{yaw}°</span>
      </footer>
    </div>
  )
}
