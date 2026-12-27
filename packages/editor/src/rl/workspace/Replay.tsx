import { useEffect, useRef, useState } from 'react'
import { Pause, Play, RotateCcw } from 'lucide-react'
import { open, resume, verdict } from '../../../../../examples/spellimals/journey'
import { hz } from '../../../../../examples/spellimals/gas'
import { speciesOf, type SpeciesId } from '../../../../../examples/spellimals/species'
import type { Battle } from '../../../../../examples/spellimals/battle'
import type { DecisionRow } from '../records'

// A tactical, top-down projection of the actual spell simulation. Its clock
// belongs to the viewport and has no connection to the training session.
function draw(canvas: HTMLCanvasElement, fight: Battle) {
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('화면을 그릴 수 없습니다.')
  const ink = '#10171b'
  const dot = (x: number, y: number, r: number, color: string) => {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
  }
  const pet = (kind: SpeciesId, color: string, elite: boolean) => {
    const ears = kind === 'rabbit' || kind === 'llama'
    for (const side of [-1, 1]) {
      if (kind === 'deer') {
        ctx.strokeStyle = color
        ctx.lineWidth = 4
        ctx.beginPath()
        ctx.moveTo(side * 9, -11)
        ctx.lineTo(side * 17, -29)
        ctx.lineTo(side * 17, -38)
        ctx.moveTo(side * 17, -29)
        ctx.lineTo(side * 26, -34)
        ctx.stroke()
      } else if (kind === 'cat') {
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.moveTo(side * 20, -23)
        ctx.lineTo(side * 19, 1)
        ctx.lineTo(side * 3, -12)
        ctx.fill()
      } else {
        ctx.beginPath()
        ctx.ellipse(side * 11, -15, 7, ears ? 18 : 7, side * 0.27, 0, 2 * Math.PI)
        ctx.fillStyle = color
        ctx.fill()
      }
    }
    if (kind === 'sheep') for (let i = -1; i <= 1; i++) dot(11 * i, -13, 10, '#e7f1f5')
    dot(0, 0, 19, color)
    if (kind === 'hippo' || kind === 'camel' || kind === 'llama') dot(0, 8, 11, '#ffffff99')
    for (const side of [-1, 1]) dot(side * 8, -1, 2.8, ink)
    dot(0, 5, 2.25, ink)
    if (elite) {
      ctx.strokeStyle = '#ffe590'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.arc(0, 0, 32, 0, Math.PI * 2)
      ctx.stroke()
    }
  }
  ctx.resetTransform()
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.lineCap = 'round'
  for (const f of fight.fields) dot(f.center.x, f.center.z, f.radius, '#93b5ff29')
  for (const m of fight.missiles) {
    ctx.beginPath()
    ctx.lineWidth = 6
    ctx.strokeStyle = m.cast.source.side === 'dawn' ? '#a1f9da' : '#ffc0a3'
    ctx.moveTo(m.previous.x, m.previous.z)
    ctx.lineTo(m.x, m.z)
    ctx.stroke()
    dot(m.x, m.z, 4, '#fff')
  }
  for (const c of fight.events) {
    if (c.kind !== 'beam' && c.kind !== 'link') continue
    ctx.beginPath()
    ctx.strokeStyle = '#fff5ba'
    ctx.lineWidth = 4
    ctx.moveTo(c.from.x, c.from.z)
    ctx.lineTo(c.to.x, c.to.z)
    ctx.stroke()
  }
  for (const f of fight.fighters) {
    const color = f.side === 'dawn' ? '#8df5cc' : '#ffac97'
    ctx.save()
    ctx.translate(f.x, f.z)
    if (f.hp <= 0) ctx.globalAlpha = 0.25
    dot(0, 0, 26, ink)
    ctx.strokeStyle = color
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.arc(0, 0, 26, -Math.PI / 2, Math.PI * ((Math.max(0, f.hp) / f.maxHp) * 2 - 0.5))
    ctx.stroke()
    pet(speciesOf(f.animal, f.side), color, f.elite)
    ctx.textAlign = 'center'
    ctx.font = '600 22px system-ui'
    ctx.strokeStyle = ink
    ctx.lineWidth = 6
    ctx.strokeText(f.animal.name, 0, 54)
    ctx.fillStyle = '#fff'
    ctx.fillText(f.animal.name, 0, 54)
    ctx.restore()
  }
}

export function Replay({
  row,
  onBrowse,
  ready,
}: {
  row: DecisionRow
  onBrowse: () => void
  ready: (key: string) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const machine = useRef<{ seek: (n: number) => void } | undefined>(undefined)
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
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
        draw(canvas.current!, fight)
        setFrame(fight.frame)
        if (fight.outcome) setPlaying(false)
      } catch (e) {
        fail(e)
      }
    }
    setError('')
    setPlaying(false)
    machine.current = { seek }
    seek(0)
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
        <select aria-label="화면 배속" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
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
