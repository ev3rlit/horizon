import { useEffect, useRef, useState } from 'react'
import { Pause, Play, RotateCcw } from 'lucide-react'
import { open, resume, verdict } from '../../../../../examples/spellimals/journey'
import { hz } from '../../../../../examples/spellimals/gas'
import { project } from '../../../../../examples/spellimals/learning/frame'
import { draw } from './tactical'
import type { Battle } from '../../../../../examples/spellimals/battle'
import type { DecisionRow } from '../records'

export function Replay({
  row,
  onBrowse,
  cursor,
  ready,
}: {
  row: DecisionRow
  cursor: { frame?: number; speed?: number }
  onBrowse: () => void
  ready: (key: string) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const machine = useRef<{ seek: (n: number) => void } | undefined>(undefined)
  const [frame, setFrame] = useState(cursor.frame ?? 0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(cursor.speed ?? 1)
  const [error, setError] = useState('')
  const event = row.event
  const end = event.verdict.frame
  const mounted = useRef({ row, ready })
  mounted.current = { row, ready }
  useEffect(() => {
    let fight: Battle | undefined
    const { row, ready } = mounted.current
    const fail = (e: unknown) => {
      setError(e instanceof Error ? e.message : '재생 불가')
      setPlaying(false)
    }
    const seek = (to: number) => {
      try {
        if (!fight || fight.frame > to) {
          fight?.dispose()
          fight = open(resume(row.event.log))
        }
        while (fight.frame < to && fight.tick()) {
          /* Reproduce every intervening game tick. */
        }
        if (to === end || fight.outcome) {
          const actual = verdict(fight.result())
          const expected = row.event.verdict
          if (
            actual.outcome !== expected.outcome ||
            actual.frame !== end ||
            actual.damage.some((n, i) => n !== expected.damage[i])
          )
            throw Error('전투 기록과 재생 결과가 다릅니다.')
        }
        draw(canvas.current!, project(fight))
        cursor.frame = fight.frame
        setFrame(fight.frame)
        if (fight.outcome) setPlaying(false)
      } catch (e) {
        fail(e)
      }
    }
    setError('')
    setPlaying(false)
    machine.current = { seek }
    seek(cursor.frame ?? 0)
    ready(row.key)
    return () => {
      fight?.dispose()
      machine.current = undefined
    }
  }, [row.key, end])
  useEffect(() => {
    if (!playing) return
    let raf = 0,
      start = 0,
      elapsed = frame
    const next = (time: number) => {
      if (start) elapsed += (Math.min(time - start, 120) * speed * hz) / 1000
      start = time
      machine.current?.seek(Math.min(end, Math.floor(elapsed)))
      if (elapsed < end) raf = requestAnimationFrame(next)
    }
    const visibility = () => {
      cancelAnimationFrame(raf)
      start = 0
      if (!document.hidden) raf = requestAnimationFrame(next)
    }
    document.addEventListener('visibilitychange', visibility)
    visibility()
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [playing, speed, row.key, end])
  function toggle() {
    onBrowse()
    if (frame >= end) machine.current?.seek(0)
    setPlaying(!playing)
  }
  return (
    <>
      <div className="rl-field">
        <canvas
          width="960"
          height="570"
          ref={canvas}
          aria-label="전투 기록 재생"
          data-rl-frame={frame}
        />
        {error && <span role="status">{error} · 아래 기록을 확인하세요.</span>}
      </div>
      <div className="rl-transport">
        <button
          data-testid="rl-play"
          aria-label={playing ? '화면 멈춤' : '화면 재생'}
          title="스페이스 · 화면 재생 / 멈춤"
          disabled={!!error}
          onClick={toggle}
        >
          {playing ? <Pause /> : frame >= end ? <RotateCcw /> : <Play />}
        </button>
        <input
          type="range"
          min={0}
          max={end}
          value={frame}
          aria-label="전투 프레임"
          disabled={!!error}
          onChange={(e) => {
            onBrowse()
            setPlaying(false)
            machine.current?.seek(e.target.valueAsNumber)
          }}
        />
        <code>
          {frame} / {end}
        </code>
        <select
          aria-label="화면 배속"
          value={speed}
          onChange={(e) => {
            cursor.speed = Number(e.target.value)
            setSpeed(cursor.speed)
          }}
        >
          {[0.25, 0.5, 1, 2, 4].map((i) => (
            <option value={i} key={i}>
              {i}×
            </option>
          ))}
        </select>
      </div>
    </>
  )
}
