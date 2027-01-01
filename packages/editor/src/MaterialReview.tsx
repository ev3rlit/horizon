import { SpatialObservation } from './SpatialObservation'
import type { Surface } from './spatial-projection'
import { useEffect, useRef, useState } from 'react'
import {
  bakeMaterial,
  materialSpatialTile,
  materialSpatialSource,
  materialProposalSchema as proposalSchema,
  type MaterialProposal as Proposal,
  type MaterialGraphCommand,
  type MaterialGraphSnapshot,
} from '@everlight/rendering/material'
import { download, draw, previewExtent, picture, type MaterialDesk } from './material-desk'

type Props = { desk: MaterialDesk }
const pretty = (value: unknown) => JSON.stringify(value, null, 2)
const bytes = (n: number) =>
  n < 1024
    ? n + ' B'
    : n < 1024 ** 2
      ? (n / 1024).toFixed(1) + ' KiB'
      : (n / 1024 ** 2).toFixed(1) + ' MiB'
type Review = { proposal: Proposal; before: MaterialGraphSnapshot; after: MaterialGraphSnapshot }
const reviews = new WeakMap<MaterialDesk, Review>()

function requestFor(desk: MaterialDesk, prompt: string) {
  return desk.graph.request(
    prompt,
    desk.selected.filter((name) => desk.state.calls.some((call) => call.options.as === name)),
  )
}
type Provider = (request: ReturnType<typeof requestFor>, signal: AbortSignal) => Promise<unknown>
const providers = new WeakMap<MaterialDesk['editor'], Provider>()
/** The host owns model selection and transport. Responses go through the same read-only review path as files. */
export function registerMaterialAssistant(editor: MaterialDesk['editor'], provider: Provider) {
  providers.set(editor, provider)
  return () => {
    if (providers.get(editor) === provider) providers.delete(editor)
  }
}

export function materialSuggestion(
  snapshot: MaterialGraphSnapshot,
  kind: 'winter' | 'rain' | 'damage',
  intensity: number,
) {
  const names = new Set(snapshot.calls.map((c) => c.options.as))
  const newName = (base: string) => {
    let name = base
    for (let i = 2; names.has(name); i++) name = base + i
    names.add(name)
    return name
  }
  const commands: MaterialGraphCommand[] = []
  function add(use: string, label: string, options: Record<string, unknown> = {}) {
    const as = newName(label)
    commands.push({ op: 'add', use, as, options })
    return { ref: as }
  }
  const base = snapshot.out ?? add('surface@1', 'base')
  const amount = Math.min(1, Math.max(0, intensity))
  let out
  if (kind === 'winter') {
    const noise = add('noise@1', 'snowfall', { sizeM: 0.12, seed: 93, octaves: 5 })
    const mask = add('smooth@1', 'snowMask', { from: noise, low: 0.25 - amount, high: 0.8 - amount })
    const top = add('surface@1', 'snow', {
      color: [0.79, 0.86, 0.96],
      roughness: 0.92,
      depthM: 0.006,
      relief: mask,
    })
    out = add('coat@1', 'winter', { base, top, share: mask, follow: 0.74, riseM: 0.003 })
  } else if (kind === 'rain')
    out = add('wet@1', 'rain', { from: base, amount, input: 'weather.rain', residual: amount * 0.4 })
  else out = add('peel@1', 'aged', { from: base, amount, stain: amount * 0.4, seed: 52 })
  commands.push({ op: 'output', as: out.ref })
  return proposalSchema.parse({
    kind: 'material.proposal',
    version: 1,
    baseDigest: snapshot.digest,
    commands,
    title: { winter: '겨울 · 눈이 쌓인 표면', rain: '비에 젖은 표면', damage: '벗겨진 피막' }[kind],
  })
}

/** Route canvas connections through the same read-only review as imported proposals. */
export function reviewMaterialChange(desk: MaterialDesk, raw: unknown) {
  const review = desk.graph.review(raw)
  if (!review.ok) return desk.error(review.error.message ?? review.error.code)
  reviews.set(desk, review.value)
  desk.error('')
  desk.open('review')
}
function Assistant({ desk }: Props) {
  const [text, setText] = useState(''),
    [prompt, setPrompt] = useState('겨울에 눈이 쌓인 벽으로 바꿔 주세요.')
  const [strength, setStrength] = useState(0.62)
  const [busy, setBusy] = useState(false)
  const active = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => active.current?.abort(), [])
  const provider = providers.get(desk.editor)
  function stage(raw: unknown) {
    reviewMaterialChange(desk, raw)
  }
  async function ask() {
    if (!provider) return
    active.current?.abort()
    const request = (active.current = new AbortController())
    setBusy(true)
    try {
      const response = await provider(requestFor(desk, prompt), request.signal)
      if (!request.signal.aborted) stage(response)
    } catch (e) {
      if (!request.signal.aborted) desk.error(String(e))
    } finally {
      if (!request.signal.aborted) setBusy(false)
    }
  }
  return (
    <>
      <section className="mt-card">
        <b>현재 그래프에서 변경안 만들기</b>
        <p className="mt-sub">
          로컬 예제는 선택한 효과를 함수로 합성합니다. 검토에서 적용하기 전까지 원본이 유지됩니다.
        </p>
        <label>
          효과 강도 {Math.round(strength * 100)}%
          <input
            aria-label="제안 강도"
            type="range"
            min="0"
            max="1"
            step=".01"
            value={strength}
            onChange={(e) => setStrength(e.currentTarget.valueAsNumber)}
          />
        </label>
        <div className="mt-row">
          {(['winter', 'rain', 'damage'] as const).map((kind, i) => (
            <button key={kind} onClick={() => stage(materialSuggestion(desk.state, kind, strength))}>
              {['겨울 변형', '젖은 표면', '박리와 얼룩'][i]}
            </button>
          ))}
        </div>
      </section>
      <section className="mt-card">
        <b>AI에 작업 요청</b>
        <textarea
          aria-label="머티리얼 변경 요청"
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <p className="mt-sub">
          {provider
            ? '프로젝트에 연결된 모델에 그래프와 함수 목록을 전달합니다.'
            : '연결된 모델이 없습니다. 요청 파일을 AI에 전달한 뒤 응답 JSON을 가져오세요.'}
        </p>
        <div className="mt-row">
          {provider &&
            (busy ? (
              <button
                onClick={() => {
                  active.current?.abort()
                  setBusy(false)
                }}
              >
                취소
              </button>
            ) : (
              <button onClick={ask}>제안 요청</button>
            ))}
          <button
            onClick={() => download(desk.state.finish + '.request.json', requestFor(desk, prompt))}
          >
            요청 파일 저장
          </button>
        </div>
        <label>
          변경안 JSON
          <input
            aria-label="변경안 파일"
            type="file"
            accept=".json"
            onChange={async (e) => {
              const file = e.target.files?.[0]
              if (!file) return
              try {
                setText(await file.text())
              } catch (e) {
                desk.error(String(e))
              }
            }}
          />
        </label>
        <textarea
          rows={4}
          aria-label="변경안 JSON 붙여넣기"
          placeholder="material.proposal"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          disabled={!text.trim()}
          onClick={() => {
            try {
              stage(JSON.parse(text))
            } catch (e) {
              desk.error(String(e))
            }
          }}
        >
          변경 검토
        </button>
      </section>
    </>
  )
}

function Preview({ state, desk, label }: Props & { state: MaterialGraphSnapshot; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [observation, bind] = useState<{ state: MaterialGraphSnapshot; surface: Surface }>()
  const [error, report] = useState('')
  useEffect(() => {
    bind(undefined)
    const canvas = ref.current
    const extentM = previewExtent(state)
    if (!canvas || !state.valid || !state.plan || !extentM) return
    const plan = state.plan
    const timer = setTimeout(() => {
      try {
        const tile = bakeMaterial(plan.surface, { width: 48, height: 48, extentM, inputs: desk.inputs })
        canvas.getContext('2d')?.drawImage(draw(picture(tile)), 0, 0)
        const source = materialSpatialTile(tile, extentM, state.digest, 'valid')
        const h = materialSpatialSource(source, 'height'),
          v = materialSpatialSource(source, 'roughness')
        if (h.state === 'ok' && v.state === 'ok') bind({ state, surface: { h: h.source, v: v.source } })
        report('')
      } catch (e) {
        report(String(e))
      }
    }, 0)
    return () => clearTimeout(timer)
  }, [state, desk.inputs])
  return (
    <div style={{ flex: 1, minWidth: 0 }}>
      <p>{label}</p>
      {state.valid && previewExtent(state) ? (
        <canvas ref={ref} width="48" height="48" style={{ width: '100%' }} aria-label={label} />
      ) : (
        <span>초안</span>
      )}
      {observation?.state === state && <SpatialObservation surface={observation.surface} />}
      {error && <p className="mt-error">{error}</p>}
    </div>
  )
}

function Review({ desk }: Props) {
  const review = reviews.get(desk)
  if (!review)
    return (
      <>
        <p>검토할 변경안이 없습니다.</p>
        <button onClick={() => desk.open('assistant')}>변경안 만들기</button>
      </>
    )
  const { before, after, proposal } = review
  const stale = proposal.baseDigest !== desk.state.digest
  const dismiss = () => {
    reviews.delete(desk)
    desk.refresh()
  }
  const rows = Object.entries(after.diff).flatMap(([op, ids]) => ids.map((as) => ({ op, as })))
  const labels: Record<string, string> = {
    added: '추가',
    removed: '삭제',
    changed: '수정',
    moved: '이동',
  }
  return (
    <>
      <b>{proposal.title}</b>
      <span className="mt-sub">
        {before.digest.slice(0, 10)} → {after.digest.slice(0, 10)} · 명령 {proposal.commands.length}개
      </span>
      <div className="mt-row">
        <Preview desk={desk} state={before} label="적용 전" />
        <Preview desk={desk} state={after} label="제안 결과" />
      </div>
      {stale && (
        <p className="mt-error">
          원본이 변경되어 적용할 수 없습니다. 현재 판을 기준으로 다시 제안하세요.
        </p>
      )}
      {after.issues.map((issue, i) => (
        <p key={i} className="mt-error">
          {issue.path.join('.')} · {issue.message ?? issue.code}
        </p>
      ))}
      <div className="mt-row">
        <button
          className="primary"
          disabled={stale || !after.valid || before.digest === after.digest}
          onClick={() => {
            if (desk.apply(proposal.commands, proposal.baseDigest)) dismiss()
          }}
        >
          변경 적용
        </button>
        <button onClick={dismiss}>거절</button>
        <button onClick={() => download(desk.state.finish + '.proposal.json', proposal)}>
          변경안 저장
        </button>
      </div>
      <p className="mt-sub">
        출력 {before.out?.ref ?? '없음'} → {after.out?.ref ?? '없음'} · 함수 정의{' '}
        {before.definitions.length} → {after.definitions.length}
      </p>
      {rows.map(({ op, as }) => {
        const left = before.calls.find((c) => c.options.as === as)
        const right = after.calls.find((c) => c.options.as === as)
        return (
          <details key={op + as} className="mt-card">
            <summary>
              {labels[op]} · {as} · {right?.use ?? left?.use}
            </summary>
            <pre>{pretty({ before: left, after: right })}</pre>
          </details>
        )
      })}
      <details>
        <summary>전체 변경 명령</summary>
        <pre>{pretty(proposal.commands)}</pre>
      </details>
    </>
  )
}

function Plan({ desk }: Props) {
  const [filter, setFilter] = useState('')
  const { plan, valid, lastGoodDigest } = desk.state
  if (!plan) return <button onClick={() => desk.open('issues')}>컴파일 진단 보기</button>
  const seen = new Map<string, number>()
  const steps = plan.steps.map((s, i) => {
    const same = seen.get(s.key)
    if (same === undefined) seen.set(s.key, i)
    return { ...s, i, same, names: plan.stepOrigins[i].map((p) => p.join(' / ')) }
  })
  return (
    <>
      {!valid && <p className="mt-error">마지막 유효 판 {lastGoodDigest?.slice(0, 10)}</p>}
      <b>
        {steps.length}개 연산 · 고유 식 {seen.size}개
      </b>
      <p className="mt-sub">
        공통 부분식 {steps.length - seen.size}개 · 동적 입력 {steps.at(-1)?.reads.join(', ') || '없음'}
      </p>
      <input
        type="search"
        placeholder="연산, 함수, 채널 검색"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <div className="mt-list">
        {steps
          .filter((s) =>
            [s.op, s.frequency, ...s.names, ...s.channels].some((v) =>
              v.toLowerCase().includes(filter.toLowerCase()),
            ),
          )
          .map((step) => (
            <details key={step.i} className="mt-card">
              <summary>
                #{step.i} {step.op} → {step.output} {step.same !== undefined && ' · 공유 #' + step.same}
              </summary>
              <p>
                {step.frequency} · 입력 {step.args.map((i) => '#' + i).join(', ') || '없음'}
              </p>
              <p className="mt-sub">
                {step.channels.join(', ')} {step.derivative && ' · 화면 미분'}
              </p>
              {plan.stepOrigins[step.i].map((owner, i) => (
                <button key={i} disabled={!valid} onClick={() => desk.select(owner[0])}>
                  {owner.join(' / ')}
                </button>
              ))}
            </details>
          ))}
      </div>
    </>
  )
}

type Measurement = Extract<ReturnType<MaterialDesk['graph']['profile']>, { ok: true }>['value']
function Profile({ desk }: Props) {
  const [capture, setCapture] = useState<{ key: string; data: Measurement }>()
  const key = JSON.stringify([desk.state.digest, desk.inputs])
  const data = capture?.key === key ? capture.data : undefined
  const frame = desk.current
  return (
    <>
      {frame && (
        <section className="mt-card">
          <b>
            최근 화면 · {frame.tile.width} × {frame.tile.height}
          </b>
          <p>작업 시작부터 표시까지 {frame.ms.toFixed(1)} ms</p>
          <p>
            WebGL2 뷰포트 GPU 시간{' '}
            {desk.timing?.digest === frame.digest && typeof desk.timing.ms === 'number'
              ? desk.timing.ms.toFixed(2) + ' ms'
              : '장치 타임스탬프 없음'}
          </p>
          <p className="mt-sub">
            출력 버퍼 {bytes(frame.tile.planes.reduce((n, p) => n + p.byteLength, 0))}
          </p>
          {frame.report.evaluation != null && (
            <details>
              <summary>중간 연산 재사용</summary>
              <pre>{pretty(frame.report.evaluation)}</pre>
            </details>
          )}
          <details>
            <summary>실행 경로 추정</summary>
            <pre>{pretty(frame.report.estimates)}</pre>
          </details>
        </section>
      )}
      <button
        disabled={!desk.state.valid || !desk.extentM}
        onClick={() => {
          const extentM = desk.extentM
          if (!extentM) return
          const result = desk.graph.profile({ width: 16, height: 16, extentM, inputs: desk.inputs })
          if (!result.ok) return desk.error(result.error.message ?? result.error.code)
          setCapture({ key, data: result.value })
        }}
      >
        함수별 CPU 측정 · 16 × 16
      </button>
      <span className="mt-sub">
        캐시를 비운 상태로 각 연산의 경과 시간을 합산합니다. 메모리는 첫 표본의 숫자 데이터 크기이며 객체
        관리 비용은 제외합니다.
      </span>
      {data && (
        <>
          <b>
            계측 포함 {data.ms.toFixed(2)} ms · 출력 {bytes(data.outputBytes)}
          </b>
          <p>
            실행 {data.stats.executed}개 · 공유 {data.stats.common}개
          </p>
          {[...data.costs]
            .sort((a, b) => b.ms - a.ms)
            .map((row) => (
              <button
                key={JSON.stringify(row.call)}
                className="mt-card"
                onClick={() => desk.select(row.call[0])}
              >
                <b>{row.call.join(' / ')}</b> · {row.use}
                <br />
                {row.ms.toFixed(3)} ms · {bytes(row.registerBytes)} · 연산 {row.executed}개
              </button>
            ))}
        </>
      )}
    </>
  )
}

function Cache({ desk }: Props) {
  const {
    entries,
    hits,
    misses,
    bytes: size,
    registers,
    planes,
    reused,
    executed,
    pruned,
    common,
  } = desk.graph.cache()
  const complete = desk.cacheInfo
  return (
    <>
      <section className="mt-card">
        <b>최종 프레임</b>
        <p>
          {complete.entries}개 · {bytes(complete.bytes)} · 적중 {complete.hits}회
        </p>
      </section>
      <section className="mt-card">
        <b>노드 미리보기</b>
        <p>
          {entries}개 · {bytes(size)} · 적중 {hits}회 · 새 계산 {misses}회
        </p>
        <p>
          중간값 {planes}개 평면 · 표본 {registers}개
        </p>
        <p className="mt-sub">
          최근 계산에서 {executed}개 실행, {reused}개 재사용, {pruned}개 생략, {common}개 공유
        </p>
        <button
          onClick={() => {
            desk.graph.clearCache()
            desk.refresh()
          }}
        >
          노드 캐시 비우기
        </button>
      </section>
      <button onClick={() => desk.refresh()}>새로 고침</button>
    </>
  )
}
function Issues({ desk }: Props) {
  const { issues, valid, lastGoodDigest, calls } = desk.state
  return (
    <>
      {valid && !desk.previewError && <b>그래프 검증 통과</b>}
      {desk.previewError && <p className="mt-error">{desk.previewError}</p>}
      {!valid && lastGoodDigest && <p>마지막 유효 판 {lastGoodDigest.slice(0, 10)}</p>}
      {issues.map((e, i) => {
        const index = e.path[e.path.indexOf('compose') + 1],
          call = typeof index === 'number' ? calls[index] : undefined
        return (
          <section className="mt-card" key={i}>
            <b>{call?.options.as ?? desk.state.finish}</b>
            <p className="mt-error">{e.message ?? e.code}</p>
            <p className="mt-sub">
              {e.code} · {e.path.join('.')}
            </p>
            <button
              onClick={() => {
                if (call) desk.select(call.options.as)
                desk.open(call ? 'inspector' : calls.length ? 'stack' : 'library')
              }}
            >
              {call ? '입력 확인' : calls.length ? '최종 출력 설정' : '첫 함수 추가'}
            </button>
          </section>
        )
      })}
      {desk.message && <p className="mt-error">{desk.message}</p>}
    </>
  )
}
export default function MaterialReview({ desk, mode }: Props & { mode: string; id: string }) {
  if (mode === 'assistant') return <Assistant desk={desk} />
  if (mode === 'review') return <Review desk={desk} />
  if (mode === 'plan') return <Plan desk={desk} />
  if (mode === 'profile') return <Profile desk={desk} />
  if (mode === 'cache') return <Cache desk={desk} />
  if (mode === 'issues') return <Issues desk={desk} />
  return (
    <>
      <div className="mt-row">
        <button disabled={!desk.state.canUndo} onClick={() => desk.undo()}>
          실행 취소
        </button>
        <button disabled={!desk.state.canRedo} onClick={() => desk.redo()}>
          다시 실행
        </button>
      </div>
      {desk.history.length ? (
        desk.history.map((item, i) => (
          <div key={i} className="mt-card">
            {item}
          </div>
        ))
      ) : (
        <p>아직 편집 이력이 없습니다.</p>
      )}
    </>
  )
}
