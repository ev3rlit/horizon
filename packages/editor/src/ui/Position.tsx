import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent as Press } from 'react'
import { Check, X, Move3D } from 'lucide-react'
import type { Vec3 } from '../../../../src/engine/world'
import type { Editor } from '../model/editor'
import type { Scene } from '../host/scene'
import type { Pair } from '../model/workspace'
import { axes, displacement, pivotOf, type Motion } from '../model/position'
import { axisTravel, guideBoxes, projectHandles, wirePath, type Handle } from '../host/handles'
import { Button } from './controls'

type Props = { editor: Editor; id: string; draft: Motion }
export function PositionForm({ editor, id, draft }: Props) {
  const valid = displacement(draft).every(Number.isFinite)
  return (
    <form
      className="position-form"
      aria-label={draft.id + ' 위치 편집'}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
        e.preventDefault()
        e.stopPropagation()
        editor.discard(id)
      }}
      onSubmit={(e) => {
        e.preventDefault()
        if (valid && !editor.busy) void editor.commitMotion(id)
      }}
    >
      <div className="position-header">
        <Move3D />
        <strong title={draft.id}>{draft.id}</strong>
        <small>{draft.property === 'path' ? '시작점' : '위치'} · m</small>
        <Button label="위치 적용" type="submit" icon={Check} disabled={editor.busy || !valid} />
        <Button label="위치 취소" icon={X} disabled={editor.busy} onClick={() => editor.discard(id)} />
      </div>
      <div className="coordinates">
        {axes.map((i) => (
          <label key={i} className={'component axis-' + i}>
            <b>{'XYZ'[i]}</b>
            <input
              aria-label={'XYZ'[i] + ' 좌표'}
              type="number"
              step="any"
              required
              disabled={editor.busy}
              value={draft.values[i]}
              onFocus={(e) => e.target.select()}
              onChange={(e) => editor.moveAxis(id, i, e.target.value)}
            />
          </label>
        ))}
      </div>
      {editor.game.revision !== draft.revision && (
        <small className="stale">
          초안 v{draft.revision} · 현재 월드 v{editor.game.revision}
        </small>
      )}
    </form>
  )
}

type Drag = { pointer: number; start: Pair; scale: Pair; axis: Handle; value: number }
const stepSize = (e: { altKey: boolean; shiftKey: boolean }) => (e.altKey ? 0.1 : e.shiftKey ? 10 : 1)
export function MoveHandles({ scene, editor, id, draft }: Props & { scene: Scene }) {
  const layer = useRef<HTMLDivElement>(null)
  const [size, resize] = useState<Pair>([0, 0])
  const drag = useRef<Drag>(undefined)
  useLayoutEffect(() => {
    const el = layer.current!
    const read = () => resize([el.clientWidth, el.clientHeight])
    const observer = new ResizeObserver(read)
    observer.observe(el)
    read()
    return () => observer.disconnect()
  }, [])
  const sections = scene.sections
  const boxes = useMemo(() => guideBoxes(sections ?? [], draft.id), [sections, draft.id])
  const pose = scene.views.get(id)?.pose
  const feature = editor.game.world.architecture.features.find((t) => t.id === draft.id)
  const delta = displacement(draft)
  const valid = !!feature && draft.revision === editor.game.revision && delta.every(Number.isFinite)
  const pivot = feature ? pivotOf(feature) : undefined
  const center =
    pose && valid && pivot
      ? projectHandles(pose, size, pivot.map((v, i) => v + delta[i]) as Vec3)
      : undefined
  const move = (e: Press<HTMLButtonElement>) => {
    const d = drag.current
    if (!d || d.pointer !== e.pointerId || editor.busy) return
    const meters = axisTravel(
      d.axis,
      (e.clientX - d.start[0]) * d.scale[0],
      (e.clientY - d.start[1]) * d.scale[1],
    )
    if (meters === undefined) return
    const step = stepSize(e)
    editor.moveAxis(
      id,
      d.axis.axis,
      String(Number((d.value + Math.round(meters / step) * step).toFixed(5))),
    )
  }
  const active = center?.axes.map((axis, i, others) => {
    const near = others.slice(0, i).some((a) => axis.ux * a.ux + axis.uy * a.uy > 0.9)
    const distance = near ? 41 : Math.max(54, Math.min(84, size[0] * 0.17, size[1] * 0.21))
    return { axis, x: center.x + distance * axis.ux, y: center.y + distance * axis.uy }
  })
  const path = center ? wirePath(boxes, delta, center.pixel) : undefined
  const onScreen = center && center.x >= 0 && center.y >= 0 && center.x <= size[0] && center.y <= size[1]
  return (
    <div className="move-layer" ref={layer}>
      {center && active && (
        <>
          <svg className="motion-guides" aria-hidden>
            <path className="wire-shadow" d={path} />
            <path className="wire" d={path} />
            {active.map(({ axis: { axis }, x, y }) => (
              <line key={axis} className={'axis-' + axis} x1={center.x} y1={center.y} x2={x} y2={y} />
            ))}
          </svg>
          <i className="axis-pivot" style={{ left: center.x, top: center.y }} />
          {active.map(({ axis, x, y }) => {
            const i = axis.axis
            const name = 'XYZ'[i] + '축 이동'
            return (
              <button
                key={i}
                type="button"
                className={'axis-handle axis-' + i}
                style={{ left: x, top: y }}
                aria-label={name}
                title={name + ' · 드래그 또는 방향키 1m · Shift 10m · Alt 0.1m'}
                disabled={editor.busy}
                onPointerDown={(e) => {
                  if (e.button !== 0 || !e.isPrimary || drag.current) return
                  e.stopPropagation()
                  const rect = layer.current!.getBoundingClientRect()
                  drag.current = {
                    pointer: e.pointerId,
                    start: [e.clientX, e.clientY],
                    scale: [size[0] / rect.width, size[1] / rect.height],
                    axis,
                    value: Number(draft.values[i]),
                  }
                  e.currentTarget.setPointerCapture(e.pointerId)
                }}
                onPointerMove={move}
                onPointerUp={(e) => {
                  if (drag.current?.pointer === e.pointerId) {
                    move(e)
                    drag.current = undefined
                  }
                }}
                onPointerCancel={(e) => {
                  if (drag.current?.pointer !== e.pointerId) return
                  editor.moveAxis(id, i, String(drag.current.value))
                  drag.current = undefined
                }}
                onLostPointerCapture={(e) => {
                  if (drag.current?.pointer === e.pointerId) drag.current = undefined
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') editor.discard(id)
                  else if (e.key === 'Enter') void editor.commitMotion(id)
                  else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
                    const direction = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : -1
                    editor.moveAxis(
                      id,
                      i,
                      String(Number((Number(draft.values[i]) + direction * stepSize(e)).toFixed(5))),
                    )
                  } else return
                  e.preventDefault()
                  e.stopPropagation()
                }}
              >
                {'XYZ'[i]}
              </button>
            )
          })}
        </>
      )}
      {valid && pose && size[0] > 0 && !onScreen && (
        <div className="off-camera">선택한 위치가 화면 밖에 있습니다</div>
      )}
      <PositionForm {...{ editor, id, draft }} />
    </div>
  )
}
