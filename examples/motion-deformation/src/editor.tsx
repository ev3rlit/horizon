import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, useMemo } from 'react'
import {
  ChevronRight,
  RotateCcw,
  LocateFixed,
  Footprints,
  StepForward,
  Repeat2,
  Save,
  Undo2,
  Box,
} from 'lucide-react'
import type { Editor } from '../../../packages/editor/src/model/editor'
import type { Presentation } from '../../../packages/editor/src/host/presentation'
import { PlayControls } from '../../../packages/editor/src/ui/DebugPanels'
import { devices } from './devices'
import { controls, Hall, edited, duplicate, recipe, snap, type Input } from './hall'
import { visibleControls } from './bench'
import { viewport } from './viewport'
import type { Control, Values } from './types'
import './style.css'
import type { Trace } from './measure'
import { Evidence } from './timeline'

export function present(source: unknown): Presentation {
  const layout = recipe.parse(source)
  const trace: Trace | undefined = new URLSearchParams(location.search).has('measure')
    ? { frames: [], simulation: [], released: false, query: '', stops: 0 }
    : undefined
  if (trace) Object.assign(window, { motionTrace: trace })
  let hall: Hall | undefined,
    session = -1,
    revision = -1,
    wasRunning = false
  let baseline: Hall['snapshots'] = []
  let recorded: Input[] = [],
    playback: Input[] = []
  let selected = { part: '', key: '' },
    savedBody: Values | undefined
  let history: { id: string; before: Values }[] = []
  let failure = ''
  let unsub: (() => void) | undefined
  const validate: Presentation['validate'] = (world) => {
    controls(world, layout, devices)
  }
  function setup(editor: Editor) {
    const run = editor.playback
    const live = new Hall(layout, devices, editor.game.world)
    const sync = () => {
      const playing = !!run.baseline
      if (
        session !== run.session ||
        playing !== wasRunning ||
        (!playing && revision !== editor.game.revision)
      ) {
        if (wasRunning && live.log.length) {
          recorded = [...live.log]
          baseline = [...live.snapshots]
        }
        if (trace && wasRunning && !playing) trace.stops++
        session = run.session
        revision = editor.game.revision
        wasRunning = playing
        failure = ''
        live.restart((run.baseline ?? editor.game).world, playback)
        playback = []
        history = []
        savedBody = undefined
      }
      if (playing && !failure) {
        try {
          while (live.tick < Math.floor(run.time * 60 + 1e-6)) {
            const start = trace ? performance.now() : 0
            live.frame()
            if (trace) {
              trace.simulation.push({ tick: live.tick, ms: performance.now() - start })
              if (trace.simulation.length > 10000) trace.simulation.shift()
            }
          }
        } catch (error) {
          failure = String(error)
          run.command(editor.game, { kind: 'pause' })
        }
      }
    }
    sync()
    unsub = editor.subscribe(sync)
    return live
  }
  function View({ editor }: { editor: Editor }) {
    const live = (hall ??= setup(editor))
    useSyncExternalStore(editor.subscribe, editor.snapshot)
    const run = editor.playback
    const restoreCamera = useRef<(() => void) | undefined>(undefined)
    const canvas = useRef<HTMLCanvasElement>(null),
      mount = useRef<ReturnType<typeof viewport> | null>(null)
    const [error, fault] = useState(''),
      [api, status] = useState('준비 중'),
      [note, tell] = useState('')
    const [, refresh] = useState(0)
    const [original, inspect] = useState(false)
    const [draft, setDraft] = useState<Values>({})
    const [picked, choose] = useState('')
    const [slow, setSlow] = useState(false)
    const [preview, confirm] = useState(false)
    const id = live.focus,
      entry = live.items.get(id)!,
      d = entry.device
    const originals = useMemo(() => controls(editor.game.world, layout, devices), [editor.game.world])
    const initial = originals.get(id)?.initial ?? entry.initial
    const available = layout.sockets?.find((p) => p.scene === d.id && !originals.has(p.id))
    const editing = !run.baseline || original
    const values = editing ? { ...initial, ...draft } : live.sliders(id)
    const shown = d.controls.filter((c) => d.id !== 'bench' || visibleControls(values, c.key))
    const panel = useRef<HTMLDivElement>(null)
    const redraw = () => refresh((n) => n + 1)
    const latest = useRef({ select, change, reset })
    latest.current = { select, change, reset }
    function select(target: string, part: string, key = '') {
      if (!key && live.items.get(target)?.device.id === 'step' && /발|L0|보조판/.test(part))
        key = 'spare'
      if (live.focus !== target) {
        confirm(false)
        setDraft({})
        if (panel.current) panel.current.scrollTop = 0
      }
      live.focus = target
      selected = { part, key }
      choose(key)
      tell('')
      redraw()
    }
    function replay(target?: number) {
      playback = [...(live.log.length ? live.log : recorded)]
      run.command(editor.game, { kind: 'latest' })
      if (target) run.pauseAt = target / 60
    }
    function command(key: string, value: number) {
      live.request(live.focus, key, value)
    }
    function flush() {
      if (run.baseline && !run.playing) run.command(editor.game, { kind: 'step', seconds: 1 / 60 })
      redraw()
    }
    function change(c: Control, n: number) {
      const current = live.items.get(live.focus)!
      if (!current.device.controls.some((x) => x.key === c.key)) return
      const v = snap(c, n)
      const sliders = live.sliders(live.focus)
      if (!run.baseline || original) {
        if (!c.action) setDraft((old) => ({ ...old, [c.key]: v }))
        return
      }
      if (
        current.device.id === 'bench' &&
        ((c.key === 'tail' && !v && sliders.socket === 2) ||
          (c.key === 'socket' && v === 2 && !sliders.tail))
      ) {
        tell('꼬리 부착점이 없습니다. 천을 분리하거나 꼬리를 추가하세요.')
        return
      }
      if (!c.action)
        history = [...history.slice(-39), { id: live.focus, before: { [c.key]: sliders[c.key] } }]
      command(c.key, v)
      choose(c.key)
      tell('')
      flush()
    }
    function reset(base = false) {
      if (!run.baseline) {
        setDraft({})
        return
      }
      history = history.filter((h) => h.id !== live.focus)
      command(base ? '$default' : '$reset', 0)
      flush()
    }
    useLayoutEffect(() => {
      const view = viewport(canvas.current!, live, editor.game.world, {
        select: (...a) => latest.current.select(...a),
        change: (...a) => latest.current.change(...a),
        reset: () => latest.current.reset(),
        status,
        trace,
        error: (e) => fault(String(e)),
      })
      mount.current = view
      return () => {
        mount.current = null
        view.dispose()
      }
    }, [editor, live, live.structure])
    useLayoutEffect(() => {
      if (run.baseline) {
        restoreCamera.current ??= mount.current?.saveCamera()
      } else {
        restoreCamera.current?.()
        restoreCamera.current = undefined
      }
    }, [!!run.baseline, live.structure])
    useEffect(() => {
      mount.current?.finish()
      if (run.playing) canvas.current?.focus()
    }, [run.playing])
    useEffect(() => {
      inspect(false)
      confirm(false)
      setDraft({})
      tell('')
      if (run.baseline) canvas.current?.focus()
    }, [run.session, !!run.baseline, editor.game.revision])
    useEffect(() => {
      run.rate = slow ? 0.25 : 1
      return () => {
        run.rate = 1
      }
    }, [run, slow])
    async function publish(copy = false) {
      const current = editor.game
      if (!originals.has(id)) {
        tell('편집본에 없는 배치입니다. 최신 적용으로 확인하세요.')
        return
      }
      const world =
        copy && available
          ? duplicate(current.world, layout, id, available.id, values)
          : edited(current.world, id, values)
      const result = await editor.edit([
        { kind: 'replace', revision: current.revision, document: current.id, world },
      ])
      confirm(false)
      if (result.ok) {
        tell('편집본에 적용했습니다. 월드 저장으로 보존하세요.')
        setDraft({})
      } else tell(result.error.message ?? '편집 실패')
    }
    function batch(next: Values) {
      if (
        entry.device.id === 'bench' &&
        !(next.tail ?? values.tail) &&
        (next.socket ?? values.socket) === 2
      ) {
        tell('꼬리 부착점이 없습니다.')
        return
      }
      if (editing) {
        setDraft((old) => ({ ...old, ...next }))
        return
      }
      history = [
        ...history.slice(-39),
        { id, before: Object.fromEntries(Object.keys(next).map((k) => [k, entry.values[k]])) },
      ]
      for (const [key, v] of Object.entries(next)) command(key, v)
      flush()
    }
    const current = shown.find((c) => c.key === picked) ?? shown.find((c) => !c.action)
    const path = editor.game.world.simulation?.game.entities.findIndex((e) => e.id === id)
    const log = live.snapshots.filter((a) => a.id === id)
    const facts = entry.view.read()
    return (
      <div className="motion-view" data-station={id} data-tick={live.tick}>
        <div className="motion-toolbar">
          <PlayControls editor={editor} compact />
          {!!run.baseline && (
            <>
              <button
                title="한 틱 전진"
                aria-label="한 틱 전진"
                onClick={() => run.command(editor.game, { kind: 'step', seconds: 1 / 60 })}
              >
                <StepForward size={14} />
              </button>
              <button aria-pressed={slow} onClick={() => setSlow(!slow)}>
                {slow ? '¼×' : '1×'}
              </button>
              <button disabled={!live.log.length && !recorded.length} onClick={() => replay()}>
                <Repeat2 size={14} />
                입력 재생
              </button>
            </>
          )}
          <span className="motion-api">{api}</span>
        </div>
        <div className="motion-space">
          <div className="motion-stage">
            <canvas ref={canvas} tabIndex={0} aria-label="모션 월드" />
            <div className="motion-compass">
              {[...live.items].map(([key, a]) => (
                <button
                  key={key}
                  title={a.device.title}
                  aria-label={a.device.title + (key === a.device.id ? '' : ' 사본') + ' 보기'}
                  aria-pressed={id === key}
                  onClick={() => mount.current?.focus(key)}
                >
                  {a.device.number}
                  {key === a.device.id ? '' : '′'}
                </button>
              ))}
            </div>
            <button
              className="motion-home"
              title="입구로"
              aria-label="입구로"
              onClick={() => {
                mount.current?.home()
                select(layout.placements[0].id, '')
              }}
            >
              <LocateFixed size={17} />
            </button>
            <div className="motion-help">
              <Footprints size={15} /> WASD 이동　드래그 시선·조작　휠 확대　Esc 복귀
            </div>
            {(error || failure) && (
              <div className="motion-error" role="alert">
                {error || failure}
              </div>
            )}
          </div>
          <div ref={panel} className="motion-panel">
            <div className="motion-ident">
              <span>{d.number}</span>
              <strong>
                {d.title}
                {id === d.id ? '' : ' 사본'}
              </strong>
              <button aria-label="선택 확대" onClick={() => mount.current?.focus(id)}>
                <LocateFixed size={16} />
              </button>
            </div>
            <p>{d.instruction}</p>
            <div className="motion-layers">
              {(['bones', 'contacts', 'surface'] as const).map((s, i) => (
                <button
                  key={s}
                  aria-pressed={live.show[s]}
                  onClick={() => {
                    live.show[s] = !live.show[s]
                    live.refresh()
                    redraw()
                  }}
                >
                  {['골격', '접촉', '표면'][i]}
                </button>
              ))}
            </div>
            {run.baseline && (
              <div className="motion-layers">
                <button
                  aria-pressed={!original}
                  onClick={() => {
                    inspect(false)
                    setDraft({})
                  }}
                >
                  실행값
                </button>
                <button
                  aria-pressed={original}
                  onClick={() => {
                    if (run.playing) run.command(editor.game, { kind: 'pause' })
                    inspect(true)
                  }}
                >
                  원본 편집
                </button>
              </div>
            )}
            <div className="motion-caption">
              {editing ? '편집본 · 초기값' : '플레이 · 조작'}
              <span>{run.baseline ? live.tick + ' 틱' : 'v' + editor.game.revision}</span>
            </div>
            {shown.map((c) => {
              const value = values[c.key]
              return c.action ? (
                <button
                  className="motion-trigger"
                  key={c.key}
                  disabled={editing}
                  onClick={() => change(c, entry.values[c.key] + 1)}
                >
                  {c.label}
                  <ChevronRight size={15} />
                </button>
              ) : (
                <label
                  key={c.key}
                  data-control={c.key}
                  className={'motion-param' + (c.key === picked ? ' picked' : '')}
                  title={c.hint}
                  onFocus={() => choose(c.key)}
                >
                  {c.label}
                  {c.options ? (
                    <select value={value} onChange={(e) => change(c, +e.currentTarget.value)}>
                      {c.options.map((s, i) => (
                        <option key={s} value={c.min + c.step * i}>
                          {s}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <>
                      <output>
                        {Number(value.toFixed(4))} {c.unit}
                      </output>
                      <input
                        type="range"
                        aria-label={c.label}
                        min={c.min}
                        max={c.max}
                        step={c.step}
                        value={value}
                        onChange={(e) => change(c, +e.currentTarget.value)}
                      />
                    </>
                  )}
                </label>
              )
            })}
            <div className="motion-ops">
              {editing ? (
                <button onClick={() => setDraft({})}>수정 취소</button>
              ) : (
                <>
                  <button onClick={() => reset()}>
                    <RotateCcw size={14} />
                    다시 시도
                  </button>
                  <button onClick={() => reset(true)}>기본값</button>
                  <button
                    disabled={!history.some((row) => row.id === id)}
                    onClick={() => {
                      const [prev] = history.splice(
                        history.findLastIndex((row) => row.id === id),
                        1,
                      )
                      for (const [k, n] of Object.entries(prev.before)) command(k, n)
                      flush()
                    }}
                  >
                    <Undo2 size={14} />한 단계 빼기
                  </button>
                </>
              )}
              <button
                disabled={editor.busy || !originals.has(id)}
                onClick={() => (editing ? void publish() : confirm(!preview))}
              >
                <Save size={14} />
                {editing ? '편집 적용' : '프로젝트에 남기기'}
              </button>
              {d.id === 'body' && (
                <button
                  onClick={() => {
                    savedBody = Object.fromEntries(
                      ['legs', 'length', 'tail', 'spine'].map((k) => [k, values[k]]),
                    )
                    tell('몸을 기억했습니다.')
                    redraw()
                  }}
                >
                  이 몸 기억
                </button>
              )}
              {savedBody && ['step', 'wind', 'drop', 'bench'].includes(d.id) && (
                <button onClick={() => batch(savedBody!)}>기억한 몸 가져오기</button>
              )}
              {!editing && id === 'drop' && live.items.has('bench') && (
                <button
                  disabled={!!entry.values.load || live.ballOwner !== 'drop'}
                  onClick={() => {
                    command('$send', 1)
                    live.request('bench', 'kit', 1)
                    flush()
                    mount.current?.focus('bench')
                  }}
                >
                  공을 조립대로
                </button>
              )}
              {!editing && id === 'bench' && live.items.has('drop') && (
                <button
                  disabled={live.ballOwner !== 'bench'}
                  onClick={() => {
                    command('$return', 1)
                    flush()
                    mount.current?.focus('drop')
                  }}
                >
                  낙하대로 회수
                </button>
              )}
            </div>
            {preview && !editing && (
              <div className="motion-diff">
                <div className="motion-caption">{id} · 초기값 변경</div>
                {d.controls
                  .filter((c) => !c.action && initial[c.key] !== values[c.key])
                  .map((c) => (
                    <div key={c.key} className="motion-fact">
                      <span>{c.label}</span>
                      <b>
                        {initial[c.key]} → {values[c.key]} {c.unit}
                      </b>
                    </div>
                  ))}
                <p>
                  자세·속도·이벤트 이력은 저장하지 않습니다. 적용 후 최신 적용 또는 정지로 확인하세요.
                </p>
                <div className="motion-ops">
                  {available && (
                    <button disabled={editor.busy} onClick={() => void publish(true)}>
                      새 배치로 복제
                    </button>
                  )}
                  <button disabled={editor.busy} onClick={() => void publish()}>
                    이 배치에 적용
                  </button>
                  <button onClick={() => confirm(false)}>취소</button>
                </div>
              </div>
            )}
            {note && <p role="status">{note}</p>}
            {run.baseline && <Evidence hall={live} baseline={baseline} seek={replay} />}
            <div className="motion-caption">측정값</div>
            {Object.entries(facts).map(([key, value]) => (
              <div className="motion-fact" key={key}>
                <span>{key}</span>
                <b>{value}</b>
              </div>
            ))}
            <div className="motion-caption">
              <Box size={13} />
              선택한 원본
            </div>
            <p>{entry.view.trace?.(selected.part || d.title) ?? selected.part}</p>
            {current && (
              <p>
                {current.label} ·{' '}
                {live.log.findLast((x) => x.id === id && x.key === current.key)?.tick ?? 0} 틱 ·{' '}
                {layout.instance}/{id} · 배치 {entry.generation}
              </p>
            )}
            <code>
              {editor.original?.name} → simulation.game.entities[{path}] → {id}.{current?.key}
            </code>
            {current && (
              <button
                className="motion-locate"
                onClick={() => {
                  if (run.playing) run.command(editor.game, { kind: 'pause' })
                  inspect(true)
                  const key = current.action ? shown.find((s) => !s.action)?.key : current.key
                  panel.current
                    ?.querySelector<HTMLElement>('[data-control="' + key + '"] :is(input,select)')
                    ?.focus()
                }}
              >
                선언 위치로
              </button>
            )}
            {!!log.length && (
              <details>
                <summary>최근 2초 · 틱별 상태</summary>
                {log
                  .slice(-120)
                  .reverse()
                  .map((row) => (
                    <div key={row.tick} className="motion-fact">
                      <span>{row.tick}</span>
                      <b>{Object.values(row.facts).slice(0, 3).join(' · ')}</b>
                    </div>
                  ))}
              </details>
            )}
          </div>
        </div>
      </div>
    )
  }
  return {
    View,
    validate,
    dispose() {
      unsub?.()
      hall?.close()
    },
  }
}
