import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, LayoutGrid, Search, X } from 'lucide-react'
import type { MaterialGraphCommand, MaterialGraphEntry } from '@everlight/rendering/material'
import { describe, type MaterialDesk, type Ref } from './material-desk'
import { dimensions, type LibraryItem } from './material-library'
import { MaterialList } from './MaterialList'
import { reviewMaterialChange } from './MaterialReview'
import './material-picker.css'

type Props = {
  desk: MaterialDesk
  at: [number, number]
  point: [number, number]
  from?: Ref
  drop?: { use: string; as: string }
  find: boolean
  go: (id: string) => void
  close: () => void
  reset?: () => void
}
type Choice = {
  name: string
  detail: string
  hint: string
  label: string
  entry?: MaterialGraphEntry
  material?: LibraryItem
  input?: string
}

function output(desk: MaterialDesk, from: Ref) {
  const call = desk.state.calls.find((c) => c.options.as === from.ref)
  const ports = call && desk.entry(call.use)?.outputs
  return from.port ? ports?.find((p) => p.id === from.port) : ports?.length === 1 ? ports[0] : undefined
}

function choices(desk: MaterialDesk, find: boolean, from?: Ref, drop?: Props['drop']): Choice[] {
  if (drop) {
    const call = desk.state.calls.find((c) => c.options.as === drop.as)
    const sockets =
      call && desk.entry(call.use)?.inputs.filter((p) => p.kind === 'surface' && p.connectable)
    return (sockets ?? []).map((port) => ({
      name: drop.as + '.' + port.id,
      detail: drop.use,
      hint: '연결 검토',
      input: port.id,
      label: drop.use + ' → ' + drop.as + '.' + port.id,
    }))
  }
  if (find) {
    const labels = new Map(desk.catalog.map((entry) => [entry.use, entry.label]))
    return desk.state.calls.map(({ use, options: { as } }) => ({
      name: as,
      detail: use,
      hint: labels.get(use) ?? '',
      label: as + ' 찾기',
    }))
  }
  const port = from && output(desk, from)
  const items: Choice[] = []
  for (const entry of desk.catalog) {
    const item = { name: entry.label, detail: entry.use, entry }
    if (!from) {
      items.push({ ...item, hint: entry.category, label: entry.use + ' 여기에 추가' })
    } else if (port) {
      for (const input of entry.inputs) {
        if (!input.connectable) continue
        if (
          input.kind !== 'reference' &&
          (input.kind !== port.kind || (input.unit && input.unit !== port.unit))
        )
          continue
        items.push({
          ...item,
          input: input.id,
          hint: input.id,
          label: entry.use + ' ' + input.id + '에 연결',
        })
      }
    }
  }
  if (!from)
    for (const material of desk.library.entries) {
      items.push({
        name: material.label,
        detail: material.use,
        material,
        hint: material.familyLabel,
        label: material.use + ' 표면 추가',
      })
    }
  return items
}

// Extending a final surface advances the output. Branches keep the current finish.
// When a mask drives a new layer, feed its surface input from the current finish.
function connect(
  desk: MaterialDesk,
  entry: MaterialGraphEntry,
  input: string,
  from: Ref,
  point: Props['point'],
) {
  if (point.some((n) => !Number.isFinite(n) || Math.abs(n) > 1_000_000)) {
    desk.error('캔버스 좌표 범위를 벗어났습니다.')
    return false
  }
  const as = desk.unique(entry.use.split('@')[0])
  const commands: MaterialGraphCommand[] = [
    { op: 'add', as, use: entry.use },
    { op: 'connect', as, input, from },
  ]
  const prior = desk.state.out
  const source = output(desk, from)
  const surface = entry.outputs.find((p) => p.kind === 'surface')
  const base = entry.inputs.find((p) => p.id !== input && p.connectable && p.kind === 'surface')
  const extend = prior?.ref === from.ref && (!prior.port || prior.port === source?.id)
  const layer = prior && surface && base && source?.kind !== 'surface'
  if (layer) commands.push({ op: 'connect', as, input: base.id, from: prior })
  if (surface && (extend || layer)) commands.push({ op: 'output', as, port: surface.id })
  if (!desk.apply(commands)) return false
  desk.place(new Map([[as, point]]))
  return true
}

export default function MaterialPicker({ desk, at, point, from, drop, find, go, close, reset }: Props) {
  const [query, search] = useState('')
  const [index, highlight] = useState(0)
  const [fault, warn] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const uid = useId()
  const source = from && output(desk, from)
  const items = useMemo(
    () => choices(desk, find, from, drop),
    [desk, desk.state, desk.catalog, find, from?.ref, from?.port, drop],
  )
  const results = useMemo(() => {
    const q = query.toLowerCase().trim()
    if (!q) return items
    const ranked: Choice[][] = [[], [], []]
    const terms = q.split(/\s+/)
    for (const item of items) {
      const names = [item.name, item.detail, item.detail.split('@')[0], item.material?.id ?? ''].map(
        (s) => s.toLowerCase(),
      )
      const words = [
        ...names,
        item.hint.toLowerCase(),
        item.entry?.category.toLowerCase() ?? '',
        item.material?.keywords ?? '',
      ].join(' ')
      if (!terms.every((word) => words.includes(word))) continue
      ranked[names.includes(q) ? 0 : names.some((s) => s.startsWith(q)) ? 1 : 2].push(item)
    }
    return ranked.flat()
  }, [query, items])
  const active = results[index]
  const title = find ? '노드 찾기' : '함수 추가 검색'
  useLayoutEffect(() => {
    const pop = panel.current!
    const fit = () => {
      const clamp = (n: number, max: number) => Math.max(8, Math.min(n, max - 8)) + 'px'
      pop.style.left = clamp(at[0], window.innerWidth - pop.offsetWidth)
      pop.style.top = clamp(at[1], window.innerHeight - pop.offsetHeight)
    }
    fit()
    const size = new ResizeObserver(fit)
    size.observe(pop)
    window.addEventListener('resize', fit)
    input.current?.focus({ preventScroll: true })
    return () => {
      size.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [at[0], at[1]])
  useLayoutEffect(() => {
    const outside = (e: Event) => {
      if (!e.composedPath().includes(panel.current!)) close()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
    }
  }, [close])

  function choose(item: Choice) {
    if (drop && item.input) {
      try {
        const target = { as: drop.as, input: item.input }
        const { commands } = desk.catalogCommands(drop.use, undefined, target)
        reviewMaterialChange(desk, {
          kind: 'material.proposal',
          version: 1,
          baseDigest: desk.state.digest,
          commands,
          title: drop.use + ' → ' + item.name,
        })
      } catch (error) {
        return warn(String(error))
      }
    } else if (find) go(item.name)
    else if (item.material) {
      if (!desk.addCatalog(item.material.use, point)) return warn(desk.message)
    } else if (item.entry) {
      const ok =
        from && item.input
          ? connect(desk, item.entry, item.input, from, point)
          : desk.add(item.entry.use, {}, point)
      if (!ok) return warn(desk.message || '함수를 추가할 수 없습니다.')
    }
    close()
  }
  return createPortal(
    <div
      ref={panel}
      className="mt-picker"
      role="dialog"
      aria-label={find ? '캔버스 노드 검색' : '캔버스에 함수 추가'}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') close()
        else if (e.target !== input.current) return
        else if (e.key === 'ArrowDown' && results.length) highlight((index + 1) % results.length)
        else if (e.key === 'ArrowUp' && results.length)
          highlight((index + results.length - 1) % results.length)
        else if (e.key === 'Enter' && active) choose(active)
        else return
        e.preventDefault()
      }}
    >
      <div className="mt-picker-query">
        <Search />
        <input
          ref={input}
          type="search"
          aria-label={title}
          placeholder={find ? title : '함수 · 재료 · 원본 ID 검색'}
          autoComplete="off"
          value={query}
          aria-controls={uid}
          aria-activedescendant={active ? uid + '-' + index : undefined}
          onChange={(e) => {
            search(e.target.value)
            highlight(0)
            warn('')
          }}
        />
        <button type="button" aria-label="검색 닫기" onClick={close}>
          <X />
        </button>
      </div>
      {drop && (
        <div className="mt-picker-source">
          <span>{drop.as}에 연결할 표면 입력을 고르세요.</span>
        </div>
      )}
      {from && (
        <div className="mt-picker-source">
          <b>
            {from.ref}.{source?.id ?? from.port}
          </b>
          <span>{source ? describe(source) : '누락된 출력'}</span>
          <ArrowRight />
          입력
        </div>
      )}
      <MaterialList
        className="mt-picker-items"
        items={results}
        id={uid}
        rowHeight={46}
        active={index}
        reset={query}
      >
        {(item, i) => (
          <button
            key={item.label}
            id={uid + '-' + i}
            type="button"
            tabIndex={-1}
            aria-label={item.label}
            title={item.material && item.material.id + ' · ' + dimensions(item.material.extentM)}
            aria-current={i === index}
            onMouseDown={(e) => e.preventDefault()}
            onPointerMove={(e) => {
              if (e.pointerType === 'mouse' && (e.movementX || e.movementY)) highlight(i)
            }}
            onClick={() => choose(item)}
          >
            <b>{item.name}</b>
            <small>{item.detail}</small>
            <span>
              {item.input && <ArrowRight />}
              {item.hint}
            </span>
          </button>
        )}
      </MaterialList>
      {!results.length && (
        <p>{from || drop ? '연결할 수 있는 입력이 없습니다.' : '검색 결과가 없습니다.'}</p>
      )}
      {active?.material && (
        <div className="mt-picker-source">
          <span>
            {dimensions(active.material.extentM)} · {active.material.family} · 품질 미검증
          </span>
          <button
            onClick={() => {
              if (desk.openCatalog(active.material!.use)) close()
              else warn(desk.message)
            }}
          >
            {active.material.extentM ? '사본 열기' : '초안 열기'}
          </button>
        </div>
      )}
      {fault && <p role="alert">{fault}</p>}
      <footer>
        <span>↑ ↓ 선택　↵ {find ? '이동' : drop ? '검토' : from ? '연결' : '추가'}</span>
        {find ? (
          <button
            type="button"
            onClick={() => {
              desk.layout = { ...desk.layout, xy: {} }
              desk.refresh()
              reset?.()
              close()
            }}
          >
            <LayoutGrid />
            자동 배치
          </button>
        ) : (
          <span>{results.length}개</span>
        )}
      </footer>
    </div>,
    document.body,
  )
}
