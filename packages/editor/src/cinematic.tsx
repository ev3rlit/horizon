/** A browser timeline over immutable public edit journals and explicitly granted recording ports. @module */
import { useEffect, useRef, useState } from 'react'
import {
  edit,
  openEdits,
  record,
  type EditOp,
  type EditStore,
  type Pair,
  type Recorder,
  type Take,
  type TakeChunk,
  type TakeGrant,
  type TakeHeader,
} from '@everlight/cinematic-production'
import './cinematic.css'

export type RecordingSource = {
  header: TakeHeader
  grant: TakeGrant
  subscribe(append: (chunk: TakeChunk) => void): () => void
}
export type CinematicEditorProps = {
  initial?: EditStore
  onSave?: (data: EditStore) => void
  onFrame?: (frame: number, store: EditStore) => void
  source?: RecordingSource
  onTake?: (data: Take) => void
}
function save(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function RecorderPanel({ source, onTake }: Pick<CinematicEditorProps, 'source' | 'onTake'>) {
  const active = useRef<{ writer: Recorder; stop: () => void } | null>(null)
  const [recording, setRecording] = useState(false)
  const [status, setStatus] = useState('')
  useEffect(
    () => () => {
      active.current?.stop()
      active.current?.writer.cancel()
      active.current = null
    },
    [source],
  )
  function toggle() {
    if (active.current) {
      const { stop, writer } = active.current
      active.current = null
      stop()
      setRecording(false)
      const result = writer.stop()
      if (!result.ok) {
        setStatus(result.error.code)
        return
      }
      setStatus(result.value.id + ' · ' + result.value.chunks.length + '개 묶음')
      if (onTake) onTake(result.value)
      else save(result.value.id + '.take.json', result.value)
      return
    }
    if (!source) return
    const created = record(source.header, source.grant)
    if (!created.ok) {
      setStatus(created.error.code)
      return
    }
    const writer = created.value
    const stop = source.subscribe((chunk) => {
      const added = writer.append(chunk)
      if (!added.ok) {
        setStatus(added.error.code)
        writer.cancel()
      }
    })
    active.current = { writer, stop }
    setRecording(true)
  }
  return (
    <div className="cine-row">
      <button type="button" onClick={toggle} disabled={!source}>
        {recording ? '녹화 종료' : '역할 녹화'}
      </button>
      <span>
        {!source
          ? '실시간 관측 포트가 연결되지 않았습니다.'
          : status || source.header.roles.map((r) => r[0]).join(' · ')}
      </span>
    </div>
  )
}

function Offset({
  kind,
  placement,
  commit,
  show,
}: {
  kind: 'roll' | 'slip'
  placement: string
  commit: (op: EditOp) => void
  show: (op?: EditOp) => void
}) {
  const [value, setValue] = useState(0)
  const active = useRef(false)
  function reset() {
    active.current = false
    setValue(0)
    show()
  }
  function apply() {
    if (value) commit(edit[kind](placement, value))
    reset()
  }
  return (
    <label>
      {kind === 'roll' ? '경계 롤' : '원본 슬립'}
      <input
        type="range"
        min={-24}
        max={24}
        value={value}
        onChange={(e) => {
          const by = Number(e.target.value)
          setValue(by)
          show(by ? edit[kind](placement, by) : undefined)
        }}
        onPointerDown={(e) => {
          active.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') reset()
        }}
        onPointerUp={() => {
          if (active.current) apply()
        }}
        onPointerCancel={reset}
        onBlur={reset}
        onKeyUp={(e) => {
          if (e.key.startsWith('Arrow')) apply()
        }}
      />
      <output>
        {value > 0 ? '+' : ''}
        {value}f
      </output>
    </label>
  )
}
function ranges(entries: readonly Pair[]) {
  return entries.map(([a, b]) => '[' + a + ', ' + b + ')').join(' · ')
}

/** Mount a timeline in the editor or another React host with an isolated, optional recorder. */
export function CinematicEditor({ initial, onSave, onFrame, source, onTake }: CinematicEditorProps) {
  const [store, set] = useState(initial)
  const [draft, setDraft] = useState<EditOp>()
  const [fault, setFault] = useState('')
  const [frame, seek] = useState(0)
  const [chosen, select] = useState('')
  const preview = draft && store ? edit.preview(store, draft) : undefined
  const doc = preview?.ok ? preview.value.document : store?.document
  const clips = doc?.placements ?? []
  const clip = clips.find((c) => c.id === chosen) ?? clips[0]
  const length = clips.reduce((max, c) => Math.max(max, c.parent[1]), 1)
  const affected = preview?.ok ? preview.value.affected : store?.history.at(-1)?.affected
  async function open(file: File) {
    try {
      const result = openEdits(JSON.parse(await file.text()))
      if (!result.ok) {
        setFault(result.error.code)
        return
      }
      set(result.value)
      select('')
      setFault('')
      setDraft(undefined)
      seek(0)
    } catch {
      setFault('편집 파일을 읽지 못했습니다.')
    }
  }
  function commit(change: EditOp) {
    if (!store) return
    const r = edit.apply(store, { id: 'e' + crypto.randomUUID(), base: store.stamp, change })
    setDraft(undefined)
    if (!r.ok) {
      setFault(r.error.code)
      return
    }
    set(r.value)
    setFault('')
    onSave?.(r.value)
  }
  function move(f: number) {
    const next = Math.max(0, Math.min(length - 1, f))
    if (Number.isInteger(next)) {
      seek(next)
      if (store) onFrame?.(next, store)
    }
  }
  function split() {
    if (!clip) return
    let seq = clips.length + 1
    while (clips.some((p) => p.id === 'clip' + seq)) seq++
    const id = 'clip' + seq
    commit(edit.split(clip.id, frame, id))
    select(id)
  }
  return (
    <main className="cine-editor">
      <header>
        <h1>시네마틱 편집</h1>
        <label className="cine-file">
          편집 파일 열기
          <input
            type="file"
            accept=".json"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void open(file)
              e.target.value = ''
            }}
          />
        </label>
        <button
          disabled={!store}
          onClick={() => store && save(store.document.id + '.edits.json', store)}
        >
          사본 저장
        </button>
        <button disabled={!store || !edit.canUndo(store)} onClick={() => commit(edit.undo())}>
          실행 취소
        </button>
      </header>
      <RecorderPanel source={source} onTake={onTake} />
      {(fault || (preview && !preview.ok)) && (
        <p role="alert">{fault || (preview && !preview.ok && preview.error.code)}</p>
      )}
      {doc && store && clip ? (
        <section>
          <div className="cine-row">
            <strong>
              {doc.id} · 판 {store.stamp.revision}
            </strong>
            <button onClick={() => move(frame - 1)} aria-label="이전 프레임">
              −1
            </button>
            <label>
              프레임{' '}
              <input
                type="number"
                min={0}
                max={length - 1}
                value={frame}
                onChange={(e) => move(e.target.valueAsNumber)}
              />
            </label>
            <button onClick={() => move(frame + 1)} aria-label="다음 프레임">
              +1
            </button>
            <button onClick={split} disabled={frame <= clip.parent[0] || frame >= clip.parent[1]}>
              분할
            </button>
          </div>
          <input
            aria-label="재생 위치"
            type="range"
            value={frame}
            min={0}
            max={length - 1}
            onChange={(e) => move(e.target.valueAsNumber)}
          />
          <div className="cine-lanes">
            {[...new Set(clips.map((p) => p.track))].map((track) => (
              <div key={track} className="cine-lane" aria-label={track}>
                {clips
                  .filter((p) => p.track === track)
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={p.id === clip.id}
                      style={{
                        left: (100 * p.parent[0]) / length + '%',
                        width: (100 * (p.parent[1] - p.parent[0])) / length + '%',
                      }}
                      onClick={() => {
                        select(p.id)
                        setDraft(undefined)
                        move(p.parent[0])
                      }}
                    >
                      {p.track} / {p.id}　{ranges([p.parent])}
                    </button>
                  ))}
              </div>
            ))}
            <i style={{ left: (100 * frame) / length + '%' }} />
          </div>
          <div className="cine-controls" key={clip.id}>
            <Offset placement={clip.id} kind="roll" commit={commit} show={setDraft} />
            <Offset placement={clip.id} kind="slip" commit={commit} show={setDraft} />
          </div>
          <h2>원본 {ranges([clip.source])}</h2>
          <code>
            placements / {clips.indexOf(clip)} / {clip.id}
          </code>
          {Object.entries(clip.bindings).map(([role, media]) => {
            const sourceMedia = doc.media.find((m) => m.id === media)!
            return (
              <div className="cine-row" key={role}>
                <label>
                  {role} 테이크{' '}
                  <select
                    value={media}
                    onChange={(e) => commit(edit.replace(clip.id, role, e.target.value))}
                  >
                    {doc.media
                      .filter((m) => m.role === role)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id} @ {m.revision}
                        </option>
                      ))}
                  </select>
                </label>
                <span>사용 가능 {ranges([sourceMedia.handles])}</span>
                <code>{sourceMedia.dependencies.join(' · ')}</code>
              </div>
            )
          })}
          <footer>
            {draft ? '미리보기' : '재출력 후보'}　{affected ? ranges(affected) : '변경 없음'}
          </footer>
        </section>
      ) : (
        <p>테이크와 배치 정보를 담은 편집 파일을 열어 주세요.</p>
      )}
    </main>
  )
}
