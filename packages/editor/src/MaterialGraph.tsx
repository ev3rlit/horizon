import { useState, useRef, useEffect } from 'react'
import { type MaterialDesk, describe, picture, draw } from './material-desk'
import { MaterialList } from './MaterialList'
import { dimensions, type LibraryItem } from './material-library'
import { bakeMaterial, type MaterialGraphEntry } from '@everlight/rendering/material'
export const portColor = (kind: string) =>
  ({ surface: '#8edabc', color: '#eeac84', field: '#90b4f3', point: '#cbb1fc' })[kind] ?? '#c4c6ca'
export function Thumb({ desk, as, port }: { desk: MaterialDesk; as: string; port?: string }) {
  const target = useRef<HTMLCanvasElement>(null)
  const [fault, error] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => {
      const extentM = desk.extentM
      if (!extentM) return error('치수 확인 필요')
      const tile = desk.graph.inspect(as, port, { width: 32, height: 32, inputs: desk.inputs, extentM })
      error(tile.ok ? '' : (tile.error.message ?? tile.error.code))
      if (tile.ok) target.current?.getContext('2d')!.drawImage(draw(picture(tile.value)), 0, 0)
    }, 180)
    return () => clearTimeout(timer)
  }, [as, port, desk, desk.state.digest, desk.inputs])
  return <canvas ref={target} width={32} height={32} title={fault || as} hidden={!!fault} />
}
function CatalogDetails({
  desk,
  entry,
  close,
  compare,
}: {
  desk: MaterialDesk
  entry: LibraryItem
  close: () => void
  compare: (id: string) => void
}) {
  const variants = desk.library.variants(entry.use)
  const [choice, select] = useState('')
  const variant = choice || undefined
  const preview = useRef<HTMLCanvasElement>(null)
  const [issue, report] = useState('')
  useEffect(() => {
    const target = preview.current
    const extentM = entry.extentM
    if (!target || !extentM) return
    const ctx = target.getContext('2d')
    ctx?.clearRect(0, 0, 48, 48)
    const timer = setTimeout(() => {
      try {
        const file = desk.library.resolve(entry.use, variant)
        const candidate = desk.graph.propose({ op: 'load', source: file })
        if (!candidate.ok) throw Error(candidate.error.message ?? candidate.error.code)
        const { plan, valid } = candidate.value
        if (!valid || !plan) throw Error('구성을 확인하세요.')
        const tile = bakeMaterial(plan.surface, { width: 48, height: 48, extentM, inputs: desk.inputs })
        ctx?.drawImage(draw(picture(tile)), 0, 0)
        report('')
      } catch (error) {
        report(String(error))
      }
    }, 120)
    return () => clearTimeout(timer)
  }, [desk, entry, variant, desk.inputs])
  const counterpart = desk.library.entries.find((item) => item.id === entry.compareId)
  return (
    <section className="mt-card">
      <div className="mt-row">
        {entry.extentM && <canvas width={48} height={48} ref={preview} aria-label="재료 표면 견본" />}
        <strong>{entry.label}</strong>
        <button onClick={close}>닫기</button>
      </div>
      <small>
        {entry.use} · {entry.provider} · {entry.familyLabel} · {dimensions(entry.extentM)}
      </small>
      <p>
        {entry.primary} + {entry.secondary} · {entry.join} · {entry.condition.join(' · ')}
      </p>
      <small>seed → value (surface) · {entry.response.join(' · ')} · 품질 미검증</small>
      {issue && <p className="mt-error">{issue}</p>}
      {!entry.extentM && <p>실물 치수 근거가 부족해 초안만 엽니다.</p>}
      {!!variants.length && (
        <select value={choice} aria-label="가공 상태" onChange={(e) => select(e.target.value)}>
          <option value="">기본 상태</option>
          {variants.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      )}
      <div className="mt-row">
        <button className="primary" onClick={() => desk.openCatalog(entry.use, variant)}>
          {entry.extentM ? '사본 열기' : '초안 열기'}
        </button>
        <button disabled={!entry.extentM} onClick={() => desk.addCatalog(entry.use, undefined, variant)}>
          표면 추가
        </button>
        {counterpart && (
          <button title={counterpart.id} onClick={() => compare(counterpart.use)}>
            대조 재료
          </button>
        )}
      </div>
      <small>사본에서 함수를 펼쳐 편집하세요. 기존 마감에 표면을 추가하면 광학 경계는 유지됩니다.</small>
    </section>
  )
}
type Row =
  | { entry: MaterialGraphEntry; source?: never; path?: never }
  | { source: LibraryItem; entry?: never; path?: never }
  | { path: string; source?: never; entry?: never }
export function Library({ desk, docs = false }: { desk: MaterialDesk; docs?: boolean }) {
  const [query, search] = useState(''),
    [group, filter] = useState('')
  const list: Row[] = []
  const favorite = (use: string) => group === 'star' && desk.favorites.has(use)
  if (!group || group === 'project')
    for (const { path } of desk.assets)
      if (path.toLowerCase().includes(query.toLowerCase())) list.push({ path })
  for (const entry of desk.graph.catalog(query)) {
    if (!group || group === entry.category || favorite(entry.use)) list.push({ entry })
  }
  for (const source of desk.library.search(query)) {
    if (!group || group === source.provider || favorite(source.use)) list.push({ source })
  }
  const [focus, show] = useState<string>()
  const material = focus && desk.library.get(focus)
  const item = desk.entry(focus ?? desk.call?.use ?? '')
  return (
    <>
      <div className="mt-row">
        <input
          placeholder="함수 · 재료 · 원본 ID 검색"
          type="search"
          aria-label="함수 검색"
          value={query}
          onChange={(e) => {
            show(undefined)
            search(e.target.value)
          }}
        />
        <button
          className={group === 'star' ? 'on' : ''}
          onClick={() => filter(group === 'star' ? '' : 'star')}
          title="즐겨찾기"
        >
          ★
        </button>
      </div>
      <select
        aria-label="함수 분류"
        value={group}
        onChange={(e) => {
          show(undefined)
          filter(e.target.value)
        }}
      >
        <option value="">
          전체 · {desk.catalog.length + desk.library.entries.length + desk.assets.length}
        </option>
        <option value="project">프로젝트 머티리얼 · {desk.assets.length}</option>
        {Array.from(new Set(desk.library.entries.map((e) => e.provider))).map((provider) => (
          <option key={provider} value={provider}>
            {provider} · {desk.library.entries.filter((e) => e.provider === provider).length}
          </option>
        ))}
        <option value="star">즐겨찾기</option>
        {Array.from(new Set(desk.catalog.map((c) => c.category))).map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
      {material && (
        <CatalogDetails
          key={material.use}
          desk={desk}
          entry={material}
          compare={show}
          close={() => show(undefined)}
        />
      )}
      {!material && item && (docs || focus) && (
        <section className="mt-card">
          <div className="mt-row">
            <b>{item.use}</b>
            <button onClick={() => show(undefined)}>닫기</button>
          </div>
          <p>{item.description}</p>
          {['inputs', 'outputs'].map((k, i) => (
            <div key={k}>
              <strong>{i ? '출력' : '입력'}</strong>
              {item[k as 'inputs' | 'outputs'].map((p) => (
                <p key={p.id} style={{ color: portColor(p.kind) }}>
                  {p.id} · {describe(p)}
                </p>
              ))}
            </div>
          ))}
          <pre>
            {JSON.stringify({ use: item.use, options: { as: 'sample', ...item.defaults } }, null, 2)}
          </pre>
        </section>
      )}
      <span className="mt-sub">{list.length}개 · 캔버스에 끌어 놓거나 빈 곳을 두 번 누르세요.</span>
      <MaterialList
        items={list}
        rowHeight={55}
        reset={JSON.stringify([group, query])}
        className="mt-list mt-window"
      >
        {(row) => {
          if (row.path !== undefined)
            return (
              <div key={'asset:' + row.path} className="mt-row mt-entry">
                <button onClick={() => desk.loadAsset(row.path)}>
                  <b>{row.path}</b>
                  <small>프로젝트 사본 열기</small>
                </button>
              </div>
            )
          const entry = row.source ?? row.entry
          const use = entry.use
          const source = row.source
          const caption = source
            ? source.familyLabel + ' · ' + dimensions(source.extentM)
            : row.entry!.category + ' · ' + use.split('@')[0]
          return (
            <div key={(source ? 'material:' : 'function:') + use} className="mt-row mt-entry">
              <button
                draggable={!source || !!source.extentM}
                onDragStart={(e) =>
                  e.dataTransfer.setData(
                    source ? 'application/everlight-catalog' : 'application/everlight-function',
                    use,
                  )
                }
                aria-label={source ? use + ' 재료 정보' : use + ' 추가'}
                title={source ? source.id + ' · ' + caption : row.entry!.description}
                onClick={() => (source ? show(use) : desk.add(use))}
              >
                <b>{entry.label}</b>
                <small>{caption}</small>
              </button>
              {source ? (
                <button
                  aria-label={use + ' 사본 열기'}
                  title="편집 가능한 사본 열기"
                  onClick={() => desk.openCatalog(use)}
                >
                  열기
                </button>
              ) : (
                <button aria-label={use + ' 설명'} onClick={() => show(use)}>
                  ?
                </button>
              )}
              <button
                title="즐겨찾기 전환"
                onClick={() => {
                  if (desk.favorites.has(use)) desk.favorites.delete(use)
                  else desk.favorites.add(use)
                  desk.refresh()
                }}
              >
                {desk.favorites.has(use) ? '★' : '☆'}
              </button>
            </div>
          )
        }}
      </MaterialList>
    </>
  )
}
