import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Box,
  Check,
  ChevronRight,
  PanelsTopLeft,
  Search,
  Star,
  X,
  Activity,
  Globe2,
  Gamepad2,
  History,
  Shapes,
  Sun,
  BrainCircuit,
  Folder,
  type LucideIcon,
} from 'lucide-react'
import type { Editor, InsertTarget } from '../model/editor'
import type { Pair } from '../model/workspace'
import type { Navigation } from '../model/spatial'
import { insertCatalog, insertRows, type Choice, type InsertRow } from '../model/insert-catalog'
import { registryFor } from '../model/registry'
import { libraryFor, type Targets } from '../panels/sheets'
import { nameOf, type Recipe } from '../panels/recipes'
import { Preview } from './CanvasLibrary'
import { Entry } from './GameFields'
import { Button } from './controls'
import './insert.css'

export type InsertRequest = InsertTarget & { pointer?: Pair; view?: Navigation }

const folderIcon: Record<string, LucideIcon> = {
  'folder/world': Globe2,
  'folder/scene': Sun,
  'folder/game': Gamepad2,
  'folder/run': Activity,
  'folder/training': BrainCircuit,
  'folder/custom': Shapes,
  'folder/templates': PanelsTopLeft,
  'folder/recent': History,
  'folder/favorites': Star,
}

const preferenceKey = (kind: string) => 'everlight.insert.' + kind + '.1'
function read(kind: string): string[] {
  try {
    const values = JSON.parse(localStorage.getItem(preferenceKey(kind)) ?? '[]')
    if (Array.isArray(values)) return values.filter((x) => typeof x === 'string').slice(0, 64)
  } catch {
    /* Private storage can be disabled. */
  }
  return []
}
function write(kind: string, keys: string[]) {
  try {
    localStorage.setItem(preferenceKey(kind), JSON.stringify(keys))
  } catch {
    /* Optional preference. */
  }
}

export function InsertMenu({
  editor,
  request,
  close,
  added,
}: {
  editor: Editor
  request: InsertRequest
  close: () => void
  added: (id: string | undefined, template: boolean) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [query, find] = useState('')
  const [active, select] = useState<string>()
  const [path, expand] = useState<string[]>([])
  const [favorites, star] = useState(() => read('favorites'))
  const [recent] = useState(() => read('recent'))
  const [preview, review] = useState<Recipe>()
  const [values, setValues] = useState<Targets>({})
  const [error, fail] = useState<string>()
  const { library, catalog } = useMemo(() => {
    const library = libraryFor(editor)
    return { library, catalog: insertCatalog(registryFor(editor.notes), library) }
  }, [editor, editor.notes])
  const browsing = !query.trim()
  const rows = insertRows(catalog, query, path, favorites, recent)
  const current = Math.max(
    0,
    rows.findIndex((r) => r.entry.key === active),
  )
  const selected = rows[current]
  function activate(row: InsertRow) {
    const { entry, depth, expanded } = row
    fail('')
    if (!('children' in entry)) return choose(entry)
    const next = path.slice(0, depth)
    if (!expanded) next.push(entry.key)
    expand(next)
    select(entry.key)
    search.current?.focus()
  }
  const plan = preview && library.get(preview)
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useLayoutEffect(() => {
    if (request.revision !== editor.layoutRevision || request.sheet !== editor.activeTab.id) close()
  }, [editor.layoutRevision, editor.activeTab.id, request, close])
  useLayoutEffect(() => {
    const el = dialog.current!
    if (!preview) search.current?.focus()
    else el.querySelector<HTMLButtonElement>('.confirm-insert')?.focus()
    if (!request.pointer) return
    const [x, y] = request.pointer
    const position = () => {
      el.style.left = Math.max(6, Math.min(x, window.innerWidth - el.offsetWidth - 6)) + 'px'
      el.style.top = Math.max(6, Math.min(y, window.innerHeight - el.offsetHeight - 6)) + 'px'
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(el)
    window.addEventListener('resize', position)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
    }
  }, [preview, request])
  useLayoutEffect(() => {
    dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [current, query, preview, path])
  function done(key: string, id: string | undefined, template: boolean) {
    write('recent', [key, ...recent.filter((k) => k !== key)].slice(0, 8))
    added(id, template)
  }
  function choose(choice: Choice) {
    if (choice.recipe) {
      setValues(
        editor.notes.assignments?.find((t) => nameOf(t.canvas) === nameOf(choice.item))?.values ?? {},
      )
      review(choice.recipe)
      return
    }
    const result = editor.addTool(choice.item.id, undefined, undefined, choice.item.version, request)
    if (!result.ok) return fail(result.error.message)
    done(choice.key, result.value, false)
  }
  function insert() {
    if (!preview) return
    const result = editor.insertCanvas(preview, values, request)
    if (!result.ok) return fail(result.error.message)
    done('recipe/' + nameOf(preview), result.value.values().next().value, true)
  }
  return (
    <dialog
      ref={dialog}
      className={'insert-menu' + (request.pointer ? ' by-pointer' : '')}
      aria-label="캔버스에 삽입"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onPointerDown={(e) => {
        if (e.target !== e.currentTarget) return
        const b = e.currentTarget.getBoundingClientRect()
        if (e.clientX < b.left || e.clientY < b.top || e.clientX > b.right || e.clientY > b.bottom)
          close()
      }}
    >
      <div className="insert-bar">
        {preview ? (
          <>
            <Button
              label="검색으로 돌아가기"
              icon={ArrowLeft}
              onClick={() => {
                review(undefined)
                fail('')
              }}
            />
            <strong>{preview.title}</strong>
          </>
        ) : (
          <>
            <Search />
            <input
              ref={search}
              aria-label="삽입 검색"
              placeholder="모든 오브젝트와 템플릿 검색"
              aria-haspopup={browsing ? 'tree' : 'listbox'}
              value={query}
              aria-controls="insert-results"
              role="combobox"
              aria-expanded={true}
              aria-activedescendant={selected ? 'insert-' + selected.entry.key : undefined}
              onChange={(e) => {
                find(e.target.value)
                select(e.target.value.trim() ? undefined : path.at(-1))
                fail('')
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || !selected) return
                const { entry, expanded, parent } = selected
                if (e.key === 'Enter') activate(selected)
                else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                  const index = (current + (e.key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length
                  select(rows[index].entry.key)
                } else if (browsing && e.key === 'ArrowRight' && 'children' in entry) {
                  if (expanded) select(entry.children[0]?.key)
                  else activate(selected)
                } else if (browsing && e.key === 'ArrowLeft') {
                  if (expanded) activate(selected)
                  else if (parent) select(parent)
                } else return
                e.stopPropagation()
                e.preventDefault()
              }}
            />
          </>
        )}
        <Button icon={X} label="삽입 닫기" onClick={close} />
      </div>
      {preview && plan ? (
        <div className="insert-preview">
          <Preview editor={editor} layout={plan.layout} plan={plan} />
          <p>
            오브젝트 {plan.members.length}개 · 연결 {plan.bindings.length}개
          </p>
          {Object.entries(plan.inputs).map(([name, type]) => (
            <Entry
              key={name}
              name={name}
              value={values[name] ?? ''}
              options={
                type === 'feature'
                  ? editor.game.world.architecture.features.flatMap((f) => (f.id ? [f.id] : []))
                  : type === 'entity'
                    ? (editor.game.world.simulation?.game.entities.map((e) => e.id) ?? [])
                    : undefined
              }
              set={(value) => setValues({ ...values, [name]: value })}
            />
          ))}
          <Button
            icon={Check}
            text="여기에 삽입"
            label="여기에 삽입"
            className="primary confirm-insert"
            onClick={insert}
          />
        </div>
      ) : (
        <div
          className="insert-results"
          role={browsing ? 'tree' : 'listbox'}
          aria-label="삽입 항목"
          id="insert-results"
        >
          {rows.map((row) => {
            const { entry, heading, depth, expanded, position, siblings } = row
            const branch = 'children' in entry
            const marked = favorites.includes(entry.key)
            const Icon = branch ? (folderIcon[entry.key] ?? Folder) : entry.recipe ? PanelsTopLeft : Box
            const title = branch ? entry.title : nameOf(entry.item)
            return (
              <div key={entry.key}>
                {heading && <h4>{heading}</h4>}
                <div
                  className="insert-row"
                  data-folder={branch ? entry.key : undefined}
                  style={{ paddingLeft: depth * 22 }}
                >
                  <button
                    id={'insert-' + entry.key}
                    type="button"
                    role={browsing ? 'treeitem' : 'option'}
                    aria-level={browsing ? depth + 1 : undefined}
                    aria-setsize={browsing ? siblings : undefined}
                    aria-posinset={browsing ? position : undefined}
                    aria-expanded={expanded}
                    aria-selected={row === selected}
                    aria-label={
                      !branch && entry.detail ? entry.title + ' · ' + entry.detail : entry.title
                    }
                    title={title}
                    onClick={() => activate(row)}
                  >
                    {branch && <ChevronRight className="insert-toggle" aria-hidden />}
                    <Icon aria-hidden />
                    <span>{entry.title}</span>
                    {!branch && entry.detail && <small className="insert-version">{entry.detail}</small>}
                    {branch ? (
                      <small>{entry.count}</small>
                    ) : entry.recipe ? (
                      <>
                        <small>{entry.count}개</small>
                        <ChevronRight />
                      </>
                    ) : null}
                  </button>
                  {!branch && (
                    <button
                      className="insert-star"
                      type="button"
                      aria-label={entry.title + ' 즐겨찾기'}
                      aria-pressed={marked}
                      onClick={() => {
                        const next = marked
                          ? favorites.filter((k) => k !== entry.key)
                          : [entry.key, ...favorites].slice(0, 64)
                        star(next)
                        write('favorites', next)
                        select(entry.key)
                        search.current?.focus()
                      }}
                    >
                      <Star />
                    </button>
                  )}
                </div>
              </div>
            )
          })}
          {!rows.length && <p role="status">일치하는 오브젝트나 템플릿이 없습니다.</p>}
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </dialog>
  )
}
