import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  Box,
  ChevronDown,
  ChevronRight,
  File,
  FileCode2,
  FileJson2,
  Folder,
  FolderOpen,
  Globe,
  LockKeyhole,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Settings2,
  X,
} from 'lucide-react'
import type { Projects, Folder as ProjectFolder } from '../host/projects'
import {
  treeRows,
  navigation,
  entryKind,
  toggle,
  explorerWidth,
  parents,
  type TreeRow,
} from '../model/explorer'
import { launchSheet } from '../panels/sheets'
import { materialCanvas } from '../panels/recipes'
import { savePackage } from '../model/package'
import { asIssue } from '../../../engine/src/result'
import { Button } from './controls'
import '../explorer.css'

function Icon({ row, active }: { row: TreeRow; active: boolean }) {
  if (row.kind === 'folder') {
    const Arrow = row.denied ? LockKeyhole : row.expanded ? ChevronDown : ChevronRight
    const Glyph = !row.path ? Box : row.expanded ? FolderOpen : Folder
    return (
      <>
        <Arrow className="branch" />
        <Glyph className="directory-icon" />
      </>
    )
  }
  const kind = entryKind(row.path)
  const Glyph = active
    ? Globe
    : kind === 'JSON'
      ? FileJson2
      : kind === 'YAML'
        ? FileCode2
        : kind === '프로젝트 설정'
          ? Settings2
          : File
  return <Glyph className="leaf-icon" />
}
function ExplorerDivider({ projects, folder }: { projects: Projects; folder: ProjectFolder }) {
  const width = folder.explorer.width
  const offset = useRef(0)
  const set = (n: number) => projects.updateExplorer({ width: explorerWidth(n) })
  return (
    <div
      className="explorer-divider"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={205}
      aria-valuemax={450}
      aria-label="탐색기 너비"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        offset.current = e.clientX - width
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) set(e.clientX - offset.current)
      }}
      onDoubleClick={() => set(258)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault()
          set(width + (e.key === 'ArrowRight' ? 12 : -12))
        }
      }}
    />
  )
}
export function ExplorerToggle({ projects }: { projects: Projects }) {
  if (!projects.folder) return null
  const { hidden } = projects.folder.explorer
  return (
    <Button
      icon={hidden ? PanelLeftOpen : PanelLeftClose}
      label={hidden ? '탐색기 펼치기' : '탐색기 접기'}
      title={
        (hidden ? '탐색기 펼치기' : '탐색기 접기') +
        ' · ' +
        (navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+') +
        'B'
      }
      aria-controls="project-explorer"
      aria-expanded={!hidden}
      onClick={() => projects.updateExplorer({ hidden: !hidden })}
    />
  )
}
export function Explorer({ projects, folder }: { projects: Projects; folder: ProjectFolder }) {
  const { manifest, entries, explorer } = folder
  const { width, expanded, hidden } = explorer
  const [query, search] = useState('')
  const [cursor, setCursor] = useState(projects.file?.path ?? '')
  const prior = useRef(cursor)
  const focus = useRef<string | undefined>(projects.focusPath)
  const items = useRef(new Map<string, HTMLButtonElement>())
  const rows = useMemo(
    () => treeRows(manifest.name, entries, expanded, query),
    [manifest.name, entries, expanded, query],
  )
  const current = projects.file
  const point = rows.some((r) => r.path === cursor) ? cursor : rows[0]?.path
  const filtering = !!query.trim()
  const status = projects.saving
    ? '저장 중…'
    : projects.external
      ? projects.external.kind === 'missing'
        ? '원본 없음'
        : projects.external.kind === 'invalid'
          ? '읽기 실패'
          : '충돌'
      : projects.dirty
        ? '수정됨'
        : projects.drafts
          ? '입력 중'
          : current?.readOnly
            ? '읽기 전용'
            : '저장됨'
  useLayoutEffect(() => {
    const dest = focus.current
    projects.focusPath = undefined
    if (dest === undefined || hidden) return
    focus.current = undefined
    const node = items.current.get(dest) ?? items.current.get(point ?? '')
    node?.focus({ preventScroll: true })
    node?.scrollIntoView({ block: 'nearest' })
  }, [rows, point, projects, hidden])
  function clear() {
    search('')
    const path = prior.current
    focus.current = path
    setCursor(path)
  }
  function select(path: string) {
    setCursor(path)
    items.current.get(path)?.focus()
  }
  function expand(path: string, retry = false) {
    setCursor(path)
    if (filtering || retry) {
      search('')
      focus.current = path
      projects.updateExplorer({ expanded: [...new Set([...expanded, ...parents(path), path])] })
      if (retry) void projects.refresh()
    } else projects.updateExplorer({ expanded: toggle(expanded, path) })
  }
  function run(index: number, key: string) {
    const action = navigation(rows, index, key)
    if (!action) return false
    if ('focus' in action) select(rows[action.focus].path)
    else if ('toggle' in action) expand(action.toggle)
    else if ('retry' in action) expand(action.retry, true)
    else {
      setCursor(action.open)
      void projects.open(action.open)
    }
    return true
  }
  function openMaterials(path?: string) {
    const editor = projects.editor
    try {
      const value = launchSheet(editor, editor.activeTab.id, materialCanvas, {}, editor.game.world)
      const result = editor.openLayout(savePackage(value.desk))
      if (!result.ok) return
      editor.focusTab(value.sheet)
      if (path)
        void import('../material-desk').then(({ deskFor }) => {
          if (projects.editor === editor) deskFor(editor).loadAsset(path)
        })
    } catch (error) {
      editor.report(asIssue(error, 'validation', 'canvas.open'))
    }
  }
  function onKey(e: KeyboardEvent, index: number) {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'Escape' && query) clear()
    else if (!run(index, e.key)) return
    e.preventDefault()
    e.stopPropagation()
  }
  return (
    <aside id="project-explorer" aria-label="프로젝트 탐색기" style={{ width }} hidden={hidden}>
      <div className="explorer-head">
        <strong>탐색기</strong>
        <Button icon={RefreshCw} label="파일 목록 새로 고침" onClick={() => void projects.refresh()} />
      </div>
      <details className="explorer-materials">
        <summary>머티리얼 · {projects.editor.notes.materials?.length ?? 0}</summary>
        <button className="button" onClick={() => openMaterials()}>
          표면 합성 캔버스 열기
        </button>
        {projects.editor.notes.materials?.map((item) => (
          <button className="button" key={item.path} onClick={() => openMaterials(item.path)}>
            {item.path}
          </button>
        ))}
      </details>
      <div className="explorer-filter">
        <Search />
        <input
          type="search"
          aria-label="파일 이름 검색"
          placeholder="파일 이름 검색"
          value={query}
          autoComplete="off"
          onChange={(e) => {
            if (!query) prior.current = cursor
            const text = e.currentTarget.value
            if (!text) clear()
            else search(text)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              clear()
            }
            if (rows.length && ['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) {
              e.preventDefault()
              const i = e.key === 'ArrowUp' ? rows.length - 1 : 0
              if (e.key === 'Enter') run(i, 'Enter')
              else select(rows[i].path)
            }
          }}
        />
        {query && <Button icon={X} label="검색 지우기" onClick={clear} />}
      </div>
      <div className="project-tree" role="tree" aria-label="프로젝트 파일" aria-busy={projects.opening}>
        {rows.map((row, i) => {
          const active = row.path === current?.path
          const kind = entryKind(row.path)
          const failed = row.path === projects.retryPath
          const description = [
            row.kind === 'folder' ? '폴더' : active ? '월드 · ' + kind : kind,
            active ? '현재 문서 · ' + status : undefined,
            row.readOnly ? '읽기 전용' : undefined,
            row.denied ? '접근 권한 없음 · Enter로 다시 시도' : undefined,
            failed ? '열기 실패' : undefined,
          ]
            .filter(Boolean)
            .join(' · ')
          return (
            <div key={row.path} role="none">
              <button
                role="treeitem"
                aria-level={row.level}
                aria-selected={active}
                aria-expanded={row.expanded}
                ref={(node) => {
                  if (node) items.current.set(row.path, node)
                  else items.current.delete(row.path)
                }}
                tabIndex={row.path === point ? 0 : -1}
                aria-label={row.path || manifest.name}
                aria-description={description}
                title={(row.path || manifest.name) + ' · ' + description}
                data-type={kind}
                data-root={!row.path || undefined}
                data-active={active || undefined}
                style={{ paddingInlineStart: 9 + Math.min(7, row.level - 1) * 15 }}
                onFocus={() => setCursor(row.path)}
                onClick={() => run(i, 'Enter')}
                onKeyDown={(e) => onKey(e, i)}
              >
                <Icon row={row} active={active} />
                <span className="tree-name">
                  <span>{row.label}</span>
                  {row.context && <small>{row.context}</small>}
                </span>
                {row.readOnly && <LockKeyhole className="tree-lock" />}
                {failed || row.denied ? (
                  <small className="tree-failed">{row.denied ? '권한 없음' : '오류'}</small>
                ) : (
                  active && (
                    <small
                      className={
                        projects.dirty || projects.drafts || projects.external ? 'tree-modified' : ''
                      }
                    >
                      {projects.dirty || projects.drafts || projects.external ? status : '열림'}
                    </small>
                  )
                )}
              </button>
              {row.empty && row.expanded && (
                <div className="empty-folder" style={{ paddingInlineStart: 32 + row.level * 15 }}>
                  빈 폴더
                </div>
              )}
            </div>
          )
        })}
      </div>
      {filtering && !rows.length && (
        <p className="explorer-empty" role="status">
          검색 결과가 없습니다.
        </p>
      )}
      {current && (
        <div className="explorer-document" aria-label="현재 문서">
          <div>
            <span>월드 · {entryKind(current.path)}</span>
            <strong data-modified={projects.dirty || undefined}>{status}</strong>
          </div>
          <button
            title="현재 파일 표시"
            onClick={() => {
              search('')
              setCursor(current.path)
              focus.current = current.path
              projects.updateExplorer({
                expanded: [...new Set([...expanded, ...parents(current.path)])],
              })
            }}
          >
            {current.path}
          </button>
        </div>
      )}
      <ExplorerDivider projects={projects} folder={folder} />
    </aside>
  )
}
