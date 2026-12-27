import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Focus, Pause, Play, RotateCcw } from 'lucide-react'
import { project, type GameFrame } from '../../../../../examples/spellimals/learning/frame'
import { open, resume, verdict } from '../../../../../examples/spellimals/journey'
import { hz } from '../../../../../examples/spellimals/gas'
import type { DecisionRow } from '../records/types'
import { readFrame } from './frame'
import type { Props } from '../workspace'
import { observeWorld } from '../platform/worldFrames'
import { draw as tactical } from './tactical'

type Screen = { draw: (frame: GameFrame) => void; dispose: () => void; reset: () => void }
type Sample = {
  scene: GameFrame
  episode: number
  generation: number
  decision: number
  sequence?: number
}
type Status = Pick<GameFrame, 'round' | 'frame' | 'seed'> & Omit<Sample, 'scene'>

// One surface per observer, retained while its selected slot and generation change.
// Live mode renders worker values only. Only the explicitly labelled recording mode
// owns a disposable simulator for a previously committed battle.
export default function World({ view, session, row }: { row?: DecisionRow } & Props) {
  const { slot, run, live } = view
  const host = useRef<HTMLDivElement>(null)
  const screen = useRef<Screen | undefined>(undefined)
  const [mode, setMode] = useState<'loading' | '3d' | 'map' | 'failed'>('loading')
  const [status, update] = useState<Status>()
  const [problem, warn] = useState('')
  const [playing, toggle] = useState(true)
  const [replay, restart] = useState(0)
  const paused = !!live && run?.phase === 'paused'
  const online = !!live && session.status.connected
  const data = useRef({ view, row })
  data.current = { view, row }

  useLayoutEffect(() => {
    const element = host.current!
    let closed = false
    const install = () => {
      const canvas = document.createElement('canvas')
      canvas.setAttribute('aria-label', '선택한 월드의 게임 화면')
      element.replaceChildren(canvas)
      return canvas
    }
    const canvas = install()
    function fallback() {
      if (closed) return
      screen.current?.dispose()
      const map = install()
      map.width = 960
      map.height = 570
      screen.current = { draw: (scene) => tactical(map, scene), dispose: () => {}, reset: () => {} }
      setMode(map.getContext('2d') ? 'map' : 'failed')
    }
    const lost = (e: Event) => {
      e.preventDefault()
      fallback()
    }
    canvas.addEventListener('webglcontextlost', lost, { once: true })
    import('../../../../../examples/spellimals/learning/screen')
      .then(({ openScreen }) => {
        if (closed) return
        return openScreen(canvas).then((surface) => {
          if (closed || canvas.parentElement !== element) {
            surface.dispose()
            return
          }
          screen.current = surface
          setMode('3d')
        })
      })
      .catch(fallback)
    return () => {
      closed = true
      canvas.removeEventListener('webglcontextlost', lost)
      screen.current?.dispose()
      screen.current = undefined
      element.replaceChildren()
    }
  }, [])

  const target = live ? JSON.stringify([run?.id, run?.attemptId, slot]) : row?.key
  const recording = useRef<ReturnType<typeof open> | undefined>(undefined)
  const shown = useRef<Sample | undefined>(undefined)
  useLayoutEffect(() => {
    recording.current?.dispose()
    recording.current = undefined
    shown.current = undefined
    update(undefined)
    warn('')
    toggle(true)
    if (host.current) host.current.style.visibility = 'hidden'
  }, [target, replay])
  useEffect(() => () => recording.current?.dispose(), [])

  useEffect(() => {
    const surface = screen.current
    if (!surface || mode === 'failed' || !slot) return
    function paint(next: Sample) {
      const scene = next.scene
      surface!.draw(scene)
      shown.current = next
      host.current!.style.visibility = 'visible'
      update({
        frame: scene.frame,
        round: scene.round,
        seed: scene.seed,
        episode: next.episode,
        generation: next.generation,
        decision: next.decision,
        sequence: next.sequence,
      })
      warn('')
    }
    if (shown.current) paint(shown.current)
    if (live) {
      if (!online) return
      let last = shown.current?.sequence ?? 0
      return observeWorld(
        slot,
        (after, signal) => session.worldFrame(data.current.view, slot, Math.max(last, after), signal),
        (frame) => {
          const scene = readFrame(frame)
          if (frame.sequence <= last) return
          paint({ ...frame, scene })
          last = frame.sequence
        },
        () => warn('월드 화면 수신 지연 · 다시 연결 중'),
        () => warn('새 화면 대기 중'),
      )
    }
    const saved = data.current.row
    if (!saved || !playing) return
    const { episode, generation, decision } = saved
    let raf = 0,
      previous = 0,
      fraction = 0
    let fight: ReturnType<typeof open>
    const fail = () => {
      warn('선택한 전투 기록을 재생할 수 없습니다.')
      toggle(false)
    }
    try {
      fight = recording.current ??= open(resume(saved.event.log))
      if (!shown.current) paint({ episode, generation, decision, scene: project(fight) })
    } catch {
      fail()
      return
    }
    const draw = (time: number) => {
      try {
        fraction += previous ? Math.min(0.12, (time - previous) / 1000) * hz : 0
        previous = time
        if (fraction >= 1) {
          while (fraction >= 1 && fight.tick()) fraction--
          if (fight.outcome) {
            const result = verdict(fight.result()),
              expected = saved.event.verdict
            if (
              result.frame !== expected.frame ||
              result.outcome !== expected.outcome ||
              result.damage.some((v, i) => v !== expected.damage[i])
            )
              throw Error('재생 결과 불일치')
          }
          paint({ episode, generation, decision, scene: project(fight) })
        }
        if (fight.outcome) {
          toggle(false)
          return
        }
        raf = requestAnimationFrame(draw)
      } catch {
        fail()
      }
    }
    const visibility = () => {
      cancelAnimationFrame(raf)
      previous = 0
      if (!document.hidden) raf = requestAnimationFrame(draw)
    }
    document.addEventListener('visibilitychange', visibility)
    visibility()
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      cancelAnimationFrame(raf)
    }
  }, [target, mode, session, live, slot, online, playing, replay])

  const ended = status && row && status.frame >= row.event.verdict.frame
  const waiting =
    mode === 'loading'
      ? '게임 화면 준비 중…'
      : live
        ? '선택한 월드의 첫 화면을 기다립니다.'
        : '기록을 불러오는 중입니다.'
  return (
    <>
      <div
        className="rl-world"
        data-testid="rl-world"
        data-mode={mode}
        data-source={live ? 'worker' : 'record'}
        data-slot={slot}
        data-sequence={status?.sequence}
        data-seed={status?.seed}
        data-frame={status?.frame}
        data-episode={status?.episode}
        data-decision={status?.decision}
      >
        <div className="rl-world-canvas" ref={host} />
        {!status && (
          <span className="rl-world-wait" role="status">
            {mode === 'failed' ? '화면을 만들 수 없습니다. 관측값을 확인하세요.' : problem || waiting}
          </span>
        )}
        <div className="rl-world-badges">
          <b data-live={live && online && !problem && !paused && !!status}>
            {live
              ? !online
                ? '연결 끊김'
                : paused
                  ? '학습 일시정지'
                  : problem
                    ? '수신 대기'
                    : status
                      ? '실시간'
                      : '연결 중'
              : '기록 재생'}
          </b>
          {mode === 'map' && (
            <b title="3D 화면을 열 수 없어 실제 위치를 2D로 표시합니다.">2D 전술 화면</b>
          )}
          {mode === '3d' && (
            <button
              aria-label="카메라 초기화"
              title="드래그로 회전 · 휠로 확대 · 클릭하면 초기화"
              onClick={() => screen.current?.reset()}
            >
              <Focus />
            </button>
          )}
        </div>
      </div>
      <div className="rl-world-info">
        <strong>
          {slot}
          {status ? '@' + status.generation : ''}
        </strong>
        {status && (
          <span>
            에피소드 {status.episode} · {status.round}라운드 · {status.frame}틱
          </span>
        )}
        {status && problem && !paused && online && (
          <span role="status" className="rl-warn">
            {problem}
          </span>
        )}
        {!live && status && problem && (
          <span role="alert" className="rl-warn">
            {problem}
          </span>
        )}
        {live ? (
          <span>{status?.decision === 0 ? '준비 전투' : status ? '스텝 ' + status.decision : null}</span>
        ) : (
          row && (
            <button
              aria-label={ended ? '기록 다시 재생' : playing ? '기록 일시정지' : '기록 계속'}
              onClick={() => (ended ? restart(replay + 1) : toggle(!playing))}
            >
              {ended ? <RotateCcw /> : playing ? <Pause /> : <Play />}
            </button>
          )
        )}
      </div>
    </>
  )
}
