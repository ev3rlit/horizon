import { useEffect, useRef, useState } from 'react'
import { ui } from 'everlight-engine/ui'
import type { ProjectDocument } from 'everlight-engine/modeling'
import { presentationFields } from './presentation'
import { follow, type Snapshot, type Connection } from './client'
import { liveShot, viewCanvas } from './canvas'
import type { LiveModel } from './models'
import './workspace.css'

function RuntimePanel({ kind, id }: { kind: 'game' | 'worlds'; id: string }) {
  const [state, set] = useState<Snapshot>()
  useEffect(() => {
    const connection = follow(kind, id, set, () => set(undefined))
    return connection.close
  }, [kind, id])
  return (
    state && (
      <section data-live-owner={id}>
        <h3>
          {id} · {state.revision}
        </h3>
        <pre>{JSON.stringify(state.observed ?? state, null, 2)}</pre>
      </section>
    )
  )
}

function Comparison() {
  const [state, set] = useState<Snapshot>()
  const [error, setError] = useState('')
  const connection = useRef<Connection | null>(null)
  useEffect(() => {
    const live = follow(
      'ui',
      'paired',
      (next) => {
        set(next)
        setError('')
      },
      (e) => setError(String(e)),
    )
    connection.current = live
    return live.close
  }, [])
  const view = useRef('widget-' + crypto.randomUUID())
  useEffect(() => {
    if (!state) return
    const id = requestAnimationFrame(() => {
      void connection.current
        ?.execute({
          kind: 'display',
          view: view.current,
          revision: state.revision,
          inputVersion: state.inputVersion,
          frame: state.inputVersion + 1,
          device: 1,
          phase: 'confirmed',
        })
        .catch((e) => setError(String(e)))
    })
    return () => cancelAnimationFrame(id)
  }, [state?.inputVersion, state?.writer])
  if (!state) return error && <div role="alert">{error}</div>
  const apply = (edit: object) => connection.current?.apply(edit).catch((e) => setError(String(e)))
  return (
    <section data-live-owner="paired">
      <h3>비교 계기판 · {state.revision}</h3>
      {(state.meters as number[]).map((n, i) => (
        <label key={i}>
          {['고정', '비교 A', '비교 B'][i]}
          <meter min={0} max={100} value={n} />
          <output>{n}</output>
        </label>
      ))}
      <label>
        선택
        <input
          type="number"
          min="0"
          max="100"
          key={state.selected}
          defaultValue={state.selected}
          onBlur={(e) => {
            const value = e.currentTarget.valueAsNumber
            if (value !== state.selected)
              void connection.current
                ?.execute({ kind: 'input', id: 'selected', value })
                .catch((c) => setError(String(c)))
          }}
        />
      </label>
      <button
        onClick={() =>
          apply({
            proposal: {
              scope: 'definition',
              path: ['body', 'children', 'comparison', 'inputs', 'b'],
              before: ui.input('current'),
              after: ui.input('selected'),
            },
          })
        }
      >
        선택값 연결
      </button>
      <button onClick={() => apply({ history: 'undo' })}>연결 취소</button>
      <button onClick={() => apply({ history: 'redo' })}>연결 재적용</button>
      {error && <div role="alert">{error}</div>}
    </section>
  )
}

type Inspect = ReturnType<typeof viewCanvas>['inspect']
function SurfaceOrigin({ inspect, source }: { inspect: Inspect; source: string }) {
  const [triangle, setTriangle] = useState(0),
    [corner, setCorner] = useState(0)
  const [point, setPoint] = useState<ReturnType<Inspect> | null>(null)
  return (
    <div>
      <label>
        삼각형 번호
        <input
          aria-label="삼각형 번호"
          type="number"
          min={0}
          step={1}
          defaultValue="0"
          onChange={(e) => {
            setTriangle(e.target.valueAsNumber)
            setPoint(null)
          }}
        />
      </label>
      <label>
        코너 번호
        <input
          aria-label="코너 번호"
          type="number"
          min={0}
          max={2}
          step={1}
          defaultValue="0"
          onChange={(e) => {
            setCorner(e.target.valueAsNumber)
            setPoint(null)
          }}
        />
      </label>
      <button onClick={() => setPoint(inspect(source, 'throat_coat', triangle, corner))}>
        원본 점 확인
      </button>
      {point === undefined && <small>표시 중인 판과 삼각형·코너 번호를 확인하세요.</small>}
      {point && (
        <small data-vertex={point.vertex}>
          표면 {point.revision} · 점 {point.vertex}
          {point.parents.map((p) => (
            <div key={p.mesh + p.point}>
              {p.mesh} [{p.point}] · {(100 * p.weight).toFixed(2)}%
              {Math.abs(p.handle) >= 0.00005 && ' · 접선 ' + p.handle.toFixed(4)}
            </div>
          ))}
        </small>
      )}
    </div>
  )
}

function Controls({
  state,
  doc,
  inspect,
  commit,
}: {
  inspect: Inspect
  state: Snapshot
  doc: ProjectDocument
  commit: (data: object) => void
}) {
  const [selection, select] = useState('')
  const model = doc.read()
  const throat =
    model.source.root.id === 'castella' &&
    [...model.model.parts.values()].some((part) => part.id === 'head') &&
    !!model.source.root.presentation
  const selected =
    model.model.parts.has(selection) || (throat && selection === 'throat_coat') ? selection : undefined
  const location = selected ? doc.locate(selected) : undefined
  const { fields, cause } = presentationFields(doc, selected)
  return (
    <section data-live-owner={state.target.id}>
      <h3>
        {state.target.id.toUpperCase()} · {state.revision}
      </h3>
      <button disabled={!state.canUndo} onClick={() => commit({ history: 'undo' })}>
        편집 취소
      </button>
      <button disabled={!state.canRedo} onClick={() => commit({ history: 'redo' })}>
        다시 적용
      </button>
      <select aria-label="모델 구성" value={selected ?? ''} onChange={(e) => select(e.target.value)}>
        <option value="">전체 부품</option>
        {throat && <option value="throat_coat">목과 턱 연결면 · throat_coat</option>}
        {[...model.model.parts].map(([id, part]) => (
          <option key={id} value={id}>
            {part.title} · {id}
          </option>
        ))}
      </select>
      {location?.ok &&
        [location.value.group, location.value.call, location.value.definition].map(
          (span, i) =>
            span && (
              <small key={i}>
                {['그룹', '호출', '정의'][i]} · {span.file} ({span.start.line}, {span.start.column})
              </small>
            ),
        )}
      {cause && (
        <small data-presentation={cause.node}>
          {cause.parents.length > 0 && cause.parents.join(' + ') + ' → '}
          {cause.node} · {cause.path} → {cause.value}
          {cause.source && (
            <>
              {' '}
              · {cause.source.file} ({cause.source.start.line}, {cause.source.start.column})
            </>
          )}
        </small>
      )}
      {selected === 'throat_coat' && (
        <SurfaceOrigin key={model.source.digest} inspect={inspect} source={model.source.digest} />
      )}
      {fields.map((f) => (
        <label key={f.field}>
          {f.label}
          <input
            type="number"
            key={f.value}
            min={f.min}
            max={f.max}
            step={f.step}
            defaultValue={f.value}
            data-field={f.field}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
            onBlur={(e) => {
              const el = e.currentTarget
              if (el.valueAsNumber !== f.value) {
                commit({ values: { [f.field]: el.valueAsNumber }, baseRevision: state.revision })
                el.value = String(f.value)
              }
            }}
          />
          <small>{f.field === 'widthPct' && cause ? '%' : f.unit}</small>
        </label>
      ))}
    </section>
  )
}

/** The editor owns the authoring controls. Both routes allow local camera movement. */
export function LiveWorkspace({ spectator, model }: { spectator: boolean; model: LiveModel }) {
  const host = useRef<HTMLDivElement>(null),
    active = useRef<ReturnType<typeof viewCanvas> | null>(null)
  const [scene, set] = useState<{ state: Snapshot; doc: ProjectDocument }>()
  const [error, setError] = useState('')
  useEffect(() => {
    const query = new URLSearchParams(location.search)
    const api = query.get('api') === 'webgpu' ? 'webgpu' : 'webgl2'
    const shot = liveShot(model, query.get('shot'))
    const motion = query.get('motion')
    const grow = model === 'castella' && motion === 'grow'
    const seconds = Number(query.get('time') ?? NaN)
    const hold = grow && Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined
    const play =
      grow ||
      motion === 'play' ||
      motion === 'walk' ||
      (motion !== 'still' && !matchMedia('(prefers-reduced-motion: reduce)').matches)
    const view = viewCanvas(
      host.current!,
      api,
      shot,
      spectator
        ? { grow, hold }
        : {
            grow,
            hold,
            present(doc, state) {
              set({ doc, state })
              setError('')
            },
            fault(e) {
              setError(String(e))
            },
          },
      model,
      play,
      motion === 'walk' || (motion === null && spectator),
    )
    active.current = view
    return () => {
      void view.close()
    }
  }, [spectator, model])
  const commit = (data: object) => {
    void active.current?.client.apply(data).catch((e) => setError(String(e)))
  }
  if (spectator) return <div className="live-stage live-only" ref={host} />
  return (
    <div className="live-workspace">
      <div className="live-stage" ref={host} />
      <aside>
        <h2>Live Runtime</h2>
        {error && (
          <div role="alert">
            {error}
            <button onClick={() => void active.current?.restart()}>화면 다시 열기</button>
          </div>
        )}
        {scene && (
          <Controls {...scene} commit={commit} inspect={(...args) => active.current?.inspect(...args)} />
        )}
        <Comparison />
        <RuntimePanel kind="game" id="arena" />
        <RuntimePanel kind="worlds" id="worlds" />
      </aside>
    </div>
  )
}
