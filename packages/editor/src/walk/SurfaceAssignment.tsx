import { useEffect, useRef, useState } from 'react'
import { download, type MaterialDesk } from '../material-desk'
import { dimensions } from '../material-library'
import { returnToMaterial } from '../model/material-plane'
import type { Target, Application } from '../../../../examples/rendering/materials/courtyard/yard'
import type { Pixels, Yard } from '../../../../examples/rendering/materials/courtyard/render'
import { prepareSurface, saveSurface, openSurface, type SurfaceAssignments } from './assignment'

type Props = {
  desk: MaterialDesk
  yard: Yard
  target: Target
  layers: readonly Application[]
  saved: SurfaceAssignments
  disabled: boolean
  changed: () => void
}

export function SurfaceAssignment({ desk, yard, target, layers, saved, disabled, changed }: Props) {
  const [query, search] = useState('')
  const [choice, choose] = useState('')
  const [variant, select] = useState('')
  const [issue, report] = useState('')
  const [busy, wait] = useState(false)
  const worker = useRef<Worker | undefined>(undefined)
  const fileInput = useRef<HTMLInputElement>(null)
  const active = useRef(0)
  const latestLayers = useRef(layers)
  latestLayers.current = layers
  const current = saved.get(target.index)
  const matches = desk.library.search(query)
  const picked = desk.library.get(choice)
  const variants = picked ? desk.library.variants(choice) : []
  const running = disabled || busy
  useEffect(
    () => () => {
      active.current++
      worker.current?.terminate()
      worker.current = undefined
    },
    [target, disabled],
  )
  useEffect(() => {
    if (disabled) wait(false)
  }, [disabled])
  function run(work: () => void) {
    report('')
    try {
      work()
    } catch (error) {
      report(String(error))
    }
  }
  function apply(file?: string) {
    if (disabled || worker.current) return
    run(() => {
      const imported =
        file === undefined ? undefined : openSurface(yard, saved, target, JSON.parse(file))
      const candidate =
        imported ??
        prepareSurface(
          yard,
          saved,
          target,
          picked ? desk.library.resolve(choice, variant || undefined) : desk.graph.save(),
          desk.inputs,
          layers,
        )
      const job = new Worker(new URL('./bake.worker.ts', import.meta.url), { type: 'module' })
      worker.current = job
      wait(true)
      const finish = (message: string) => {
        job.terminate()
        if (worker.current !== job) return
        worker.current = undefined
        wait(false)
        report(message)
      }
      job.onerror = (e) => finish(e.message || '부품 표면을 계산할 수 없습니다.')
      job.onmessage = ({ data }: { data: Pixels & { error?: string; digest: string } }) => {
        if (job !== worker.current) return
        finish(data.error ?? '')
        if (data.error) return
        run(() => {
          if (imported && layers !== latestLayers.current)
            throw Error('흔적이 변경되었습니다. 파일을 다시 선택하세요.')
          candidate.commit(data, data.digest)
          if (imported) yard.change(target.index, imported.layers)
          changed()
        })
      }
      job.postMessage(candidate.request)
    })
  }
  return (
    <details className="cw-surface">
      <summary>바탕 재료 · {current?.source.catalog?.use.split('@')[0] ?? '기본값'}</summary>
      <small>이 부품의 바탕만 바꿉니다. 아래 흔적과 다른 부품은 유지됩니다.</small>
      <input
        type="search"
        aria-label="부품 재료 검색"
        placeholder="오크, 황동, 콘크리트…"
        value={query}
        disabled={running}
        onChange={(e) => {
          search(e.target.value)
          choose('')
          select('')
        }}
      />
      <select
        disabled={running}
        aria-label="부품 바탕 재료"
        value={choice}
        onChange={(e) => {
          choose(e.target.value)
          select('')
        }}
      >
        <option value="">캔버스 · {desk.state.catalog?.use ?? '재료를 선택하세요'}</option>
        {matches.slice(0, 40).map((item) => (
          <option key={item.use} value={item.use} disabled={!item.extentM}>
            {item.label} · {dimensions(item.extentM)}
          </option>
        ))}
      </select>
      {matches.length > 40 && (
        <small>{matches.length}개 중 앞 40개 · 검색어로 범위를 좁혀 주세요.</small>
      )}
      {!!variants.length && (
        <select
          disabled={running}
          aria-label="부품 가공 상태"
          value={variant}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">기본 상태</option>
          {variants.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      )}
      <div>
        <button
          disabled={running || (!picked && (!desk.state.catalog || !desk.extentM || !desk.state.valid))}
          onClick={() => apply()}
        >
          {busy ? '계산 중…' : '이 부품에 적용'}
        </button>
        <input
          hidden
          ref={fileInput}
          type="file"
          accept=".json"
          aria-label="부품 배치 파일"
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (!file || running) return
            const ticket = ++active.current
            wait(true)
            try {
              const text = await file.text()
              if (ticket === active.current) apply(text)
            } catch (error) {
              if (ticket === active.current) report(String(error))
            } finally {
              if (ticket === active.current && !worker.current) wait(false)
            }
          }}
        />
        <button disabled={running} onClick={() => fileInput.current?.click()}>
          배치 열기
        </button>
        {current && (
          <>
            <button
              disabled={running}
              onClick={() =>
                run(() =>
                  download(
                    target.part + '-' + target.index + '.placement.json',
                    saveSurface(current, layers),
                  ),
                )
              }
            >
              배치 저장
            </button>
            <button
              disabled={running}
              onClick={() =>
                run(() => {
                  if (desk.load(current.source)) {
                    desk.inputs = { ...current.inputs }
                    desk.schedule()
                    returnToMaterial(desk.editor)
                  } else report(desk.message)
                })
              }
            >
              사본 편집
            </button>
            <button
              disabled={running}
              onClick={() =>
                run(() => {
                  yard.place(target)
                  saved.delete(target.index)
                  changed()
                })
              }
            >
              바탕 원복
            </button>
          </>
        )}
      </div>
      {issue && <small role="alert">{issue}</small>}
    </details>
  )
}
