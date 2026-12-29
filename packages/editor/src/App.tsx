import type { Projects } from './host/projects'
import { ProjectActions, ProjectFeedback } from './ui/ProjectActions'
import { Explorer, ExplorerToggle } from './ui/Explorer'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import {
  Search,
  ChevronDown,
  Map as MapIcon,
  ScanSearch,
  ChevronRight,
  Columns2,
  Download,
  FolderOpen,
  Keyboard,
  LayoutGrid,
  Magnet,
  Maximize2,
  Minus,
  PanelsTopLeft,
  Plus,
  Redo2,
  Save,
  Undo2,
  X,
  AlertTriangle,
  Box,
  Layers3,
} from 'lucide-react'
import { Project } from './ui/Project'
import { PackageImport, type Candidate } from './ui/Import'
import { worldFilename } from './model/imports'
import { openPackage } from './model/package'
import { download } from './host/files'
import { decode } from './host/source'
import { serializeWorld } from '../../engine/src/world'
import type { Room } from './host/room'
import { personal } from './model/preferences'
import type { Sessions } from './host/sessions'
import type { Scene } from './host/scene'
import type { Editor } from './model/editor'
import { refs, arrange, type Canvas, type Mode, type Pair } from './model/workspace'
import { Button, Modal } from './ui/controls'
import { frameTool } from './model/docking'
import { useDocking } from './ui/Docking'
import { QuickOpen } from './ui/QuickOpen'
import { splitCommand, type Jump } from './model/palette'
import { InsertMenu, type InsertRequest } from './ui/InsertMenu'
import { CanvasDialog } from './ui/CanvasLibrary'
import { CanvasGroups, focusSheet } from './ui/CanvasGroups'
import {
  allGroups,
  deckOf,
  displayDeck,
  pageFor,
  scopeOf,
  type GroupView,
  type Sheet,
} from './model/canvases'
import { Slots } from './ui/slots'
import { LayoutNode } from './ui/Layout'
import { centerOn, detail, fit, fitGroup, zoom, type Navigation, type PlaneItem } from './model/spatial'
import { MiniMap, Navigator } from './ui/Navigator'
import type { Kind } from './model/registry'
import { AddTool, ToolPanel, ToolMenu, toolTitle } from './ui/Tools'
import { showsMaterialNodes } from './model/material-plane'
import mark from '../mark.svg'

const MaterialPlane = lazy(() => import('./MaterialPlane'))

const modes = [
  ['canvas', '캔버스', LayoutGrid],
  ['tabs', '탭', PanelsTopLeft],
  ['split', '분할', Columns2],
] as const
function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState<Pair>([1440, 800])
  useLayoutEffect(() => {
    const el = ref.current!
    const read = () => setSize([el.clientWidth, el.clientHeight])
    const observer = new ResizeObserver(read)
    observer.observe(el)
    read()
    return () => observer.disconnect()
  }, [ref])
  return size
}
function useHosts(
  editor: Editor,
  scene: Scene,
  sessions: Sessions,
  parking: React.RefObject<HTMLDivElement | null>,
) {
  const [slots] = useState(() => new Slots(parking))
  useSyncExternalStore(slots.subscribe, slots.snapshot)
  const { hosts } = slots
  useLayoutEffect(() => {
    sessions.sync()
    for (const id of hosts.keys()) {
      const tool = editor.workspace.objects.find((t) => t.id === id)
      if (!tool || editor.renderer(id) !== 'viewport') scene.release(id)
      if (!tool) hosts.delete(id)
    }
  }, [editor, editor.workspace, editor.notes, hosts, scene, sessions])
  return slots
}
const asJSON = (data: unknown) =>
  new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' })

export function App({
  scene,
  editor,
  sessions,
  room,
  projects,
  prepared,
}: {
  projects: Projects
  prepared: boolean
  scene: Scene
  editor: Editor
  sessions: Sessions
  room: Room
}) {
  useSyncExternalStore(editor.subscribe, editor.snapshot)
  const { workspace, game, history } = editor
  const { objects } = workspace
  const sheet = editor.activeTab
  const layout = sheet.layout
  const scoped = scopeOf(editor, sheet.id)
  const parking = useRef<HTMLDivElement>(null)
  const slots = useHosts(editor, scene, sessions, parking)
  const frame = useRef<HTMLElement>(null)
  const windowSize = useSize(frame)
  const [sizes, setSizes] = useState<Record<string, Pair>>({})
  const resize = useCallback(
    (id: string, next: Pair) =>
      setSizes((last) => {
        const prev = last[id]
        if (prev && prev[0] === next[0] && prev[1] === next[1]) return last
        return { ...last, [id]: next }
      }),
    [],
  )
  const sizeOf = (id: string): Pair => sizes[id] ?? [windowSize[0], Math.max(1, windowSize[1] - 38)]
  const size = sizeOf(sheet.id)
  const file = useRef<HTMLInputElement>(null)
  const small = windowSize[0] < 960 || windowSize[1] < 520
  const groupCount = allGroups(deckOf(editor)).length
  const [maximizedAt, setMaximizedAt] = useState<number>()
  const groupView: GroupView = small ? 'compact' : groupCount === maximizedAt ? 'maximized' : 'all'
  // Reveal the result of a split/join immediately, even when it comes from
  // a command, layout import, or undo. Undo never re-enables maximization.
  useLayoutEffect(() => {
    if (maximizedAt !== undefined && (small || maximizedAt !== groupCount)) setMaximizedAt(undefined)
  }, [groupCount, maximizedAt, small])
  const toggleGroup = useCallback(
    (id: string) => {
      if (groupCount < 2 || small) return
      editor.focusTab(id)
      setMaximizedAt((current) => (current === groupCount ? undefined : groupCount))
      focusSheet(id)
    },
    [editor, groupCount, small],
  )
  const grouped = groupView === 'all' && groupCount > 1
  const [items, setItems] = useState<Record<string, PlaneItem[]>>({})
  const reportItems = useCallback((id: string, markers?: PlaneItem[]) => {
    setItems((previous) => {
      const next = { ...previous }
      if (markers) next[id] = markers
      else delete next[id]
      return next
    })
  }, [])
  const fitTiles = grouped ? fitGroup : fit
  const fitArea = (page: Sheet, canvas: Canvas, size: Pair) =>
    showsMaterialNodes(editor, page)
      ? fit({ kind: 'canvas', children: [...canvas.children, ...(items[page.id] ?? [])] }, size)
      : fitTiles(canvas, size)
  const positionKey = (id: string) => (grouped ? 'split/' + id : id)
  const [positions, setPositions] = useState<Record<string, Navigation | undefined>>({})
  const at = (id: string, next?: Navigation) => {
    const key = positionKey(id)
    setPositions((current) => ({ ...current, [key]: next }))
  }
  const navigate = (next?: Navigation) => at(sheet.id, next)
  const nav = positions[positionKey(sheet.id)]
  const [preferences, setPreferences] = useState(personal)
  const { snap, miniMap: mini } = preferences
  const [quick, setQuick] = useState<string>()
  const [candidate, relink] = useState<Candidate>()
  const [project, setProject] = useState(false)
  const [library, setLibrary] = useState(false)
  const [adding, setAdding] = useState(false)
  const [inserting, setInsertion] = useState<InsertRequest>()
  const [explore, browse] = useState(false)
  const [full, setFull] = useState<string>()
  const [compactTool, setCompactTool] = useState<string>()
  const [showSpatial, spatial] = useState(false)
  const [menu, setMenu] = useState<string>()
  const [help, setHelp] = useState(false)
  const { dirty: worldChanged, layoutChanged, unsaved } = projects
  useLayoutEffect(() => {
    if (!unsaved) return
    const protect = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', protect)
    return () => window.removeEventListener('beforeunload', protect)
  }, [unsaved])
  const compact = small && !showSpatial
  const current = objects.find((t) => t.id === full)
  const single =
    current ??
    (compact ? (scoped.objects.find((t) => t.id === compactTool) ?? scoped.objects[0]) : undefined)
  const selectedMenu = objects.find((t) => t.id === menu)
  const mode = 'kind' in layout ? layout.kind : 'split'
  const board = 'kind' in layout && layout.kind === 'canvas' ? layout : undefined
  const previous = useRef(new Map<string, Canvas>())
  const freshPage = useCallback((id: string) => {
    previous.current.delete(id)
    setPositions((old) => {
      const next = { ...old }
      delete next[id]
      delete next['split/' + id]
      return next
    })
  }, [])
  const area: Pair = mini && board && !single ? [size[0], Math.max(180, size[1] - 118)] : size
  const transform = nav ?? (board ? fitArea(sheet, board, area) : { x: 0, y: 0, scale: 1 })
  const backend = [...scene.views.values()].find((v) => !!v.renderer)?.renderer?.device.api
  const choose = (kind: Mode) => {
    if (board) previous.current.set(sheet.id, board)
    setFull(undefined)
    spatial(true)
    if (mode !== kind) editor.layout([arrange(scoped, kind, previous.current.get(sheet.id))], sheet.id)
    navigate(undefined)
  }
  const counts = new Map<string, number>()
  const titles = new Map(
    objects.map((t) => {
      const label = toolTitle(t, editor),
        n = (counts.get(label) ?? 0) + 1
      counts.set(label, n)
      return [t.id, n === 1 ? label : label + ' · ' + n]
    }),
  )
  const title = (id: string) => titles.get(id) ?? id
  const saveBoard = () => {
    const data = editor.exportLayout()
    download(asJSON(data), editor.workspace.id + ('kind' in data ? '.editor.json' : '.workspace.json'))
    projects.exportedLayout()
  }
  const saveWorld = async () => {
    if (projects.file) {
      await projects.save()
      return
    }
    if (!(await editor.settled()).ok) return
    download(
      new Blob([serializeWorld(editor.game.world)], { type: 'application/json' }),
      worldFilename(editor.workspace.documents.world),
    )
    projects.exportedWorld()
  }
  const openLayout = async (f: File) => {
    try {
      const { source, data } = await decode(f)
      const desk = openPackage(data)
      if (desk.workspace.documents.world !== editor.workspace.documents.world) {
        relink({ name: source.name, data })
        return
      }
      const result = editor.openLayout(data)
      if (result.ok) {
        projects.exportedLayout()
        setFull(undefined)
        setPositions({})
        previous.current.clear()
        setMenu(undefined)
      }
    } catch (error) {
      editor.report(error)
    }
  }
  useEffect(() => {
    if (!prepared) void scene.install(editor.game.world, true).catch((e) => editor.report(e))
  }, [scene, editor, prepared])
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (
        editor.leaving ||
        event.defaultPrevented ||
        event.isComposing ||
        document.querySelector('dialog[open]')
      )
        return
      const input =
        event.target instanceof HTMLElement &&
        event.target.closest('textarea,input,select,[contenteditable]')
      if (event.key === 'Escape' && !input) {
        if (document.querySelector('.fullscreen')) setFull(undefined)
        else if (groupView === 'maximized') toggleGroup(editor.activeTab.id)
        return
      }
      if (!input && !document.querySelector('.fullscreen')) {
        if ((event.metaKey || event.ctrlKey) && event.code === 'KeyB' && projects.folder) {
          event.preventDefault()
          projects.updateExplorer({ hidden: !projects.folder.explorer.hidden })
          return
        }
        const active = editor.activeTab
        if (
          event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          event.key === 'Enter' &&
          groupCount > 1 &&
          groupView !== 'compact'
        ) {
          event.preventDefault()
          toggleGroup(active.id)
          return
        }
        if ((event.metaKey || event.ctrlKey) && event.code === 'KeyP') {
          event.preventDefault()
          setQuick(event.shiftKey ? '>' : '')
          return
        }
        if (event.altKey && !event.ctrlKey && !event.metaKey && /^Digit[1-9]$/.test(event.code)) {
          const group = allGroups(deckOf(editor))[Number(event.code.slice(-1)) - 1]
          if (group) {
            event.preventDefault()
            const member = group.children[group.active].id
            editor.focusTab(member)
            focusSheet(member)
          }
          return
        }
        if ((event.metaKey || event.ctrlKey) && event.code === 'Backslash') {
          event.preventDefault()
          const command = splitCommand(editor, active.id, event.shiftKey ? 'bottom' : 'right')
          if (editor.tab(command).ok) {
            if (command.kind === 'new') freshPage(editor.activeTab.id)
            focusSheet(editor.activeTab.id)
          }
          return
        }
        if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyN') {
          event.preventDefault()
          if (editor.tab({ kind: 'new', at: active.id }).ok) {
            freshPage(editor.activeTab.id)
            focusSheet(editor.activeTab.id)
          }
          return
        }
        if (event.altKey && ['PageUp', 'PageDown'].includes(event.code)) {
          event.preventDefault()
          const visible = displayDeck(deckOf(editor), active.id, groupView)
          const group = allGroups(visible).find((g) => g.children[g.active].id === active.id)!
          const n = group.children.length
          const next = group.children[(group.active + (event.code === 'PageUp' ? -1 : 1) + n) % n]
          if (editor.tab({ kind: 'select', id: next.id }).ok) focusSheet(next.id)
          return
        }
      }
      if ((event.metaKey || event.ctrlKey) && event.code === 'KeyK') {
        event.preventDefault()
        browse(true)
        return
      }
      if (!event.metaKey && !event.ctrlKey) {
        if (event.key === '?' && !input) setHelp(true)
        return
      }
      if (event.code === 'KeyS') {
        event.preventDefault()
        if (event.shiftKey) saveBoard()
        else void saveWorld()
      }
      if (!input && (event.code === 'KeyZ' || event.code === 'KeyY')) {
        event.preventDefault()
        const direction = event.shiftKey || event.code === 'KeyY' ? 'redo' : 'undo'
        if (event.altKey) editor.travelLayout(direction)
        else void editor.travelGame(direction)
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [editor, freshPage, groupCount, groupView, toggleGroup])
  const canPan = !!board && !single
  const [focus, focusNested] = useState<{ id: string }>()
  const showTool = (id: string, center = false) => {
    const page = pageFor(editor, id)
    if (!('kind' in page.layout) || page.layout.kind !== 'canvas') return
    const tile = page.layout.children.find((t) => refs(t.content).includes(id))
    const [w, h] = sizeOf(page.id)
    const room: Pair = [w, mini ? Math.max(180, h - 118) : h]
    if (grouped && !center && fitGroup(page.layout, room).scaleY) at(page.id)
    else if (tile) at(page.id, center ? centerOn(tile, room) : frameTool(page.layout, id, room))
  }
  const reveal = (id: string) => {
    const page = pageFor(editor, id)
    if (page.id !== sheet.id && !editor.tab({ kind: 'select', id: page.id }).ok) return
    if (!editor.layout([{ kind: 'activate', id }], page.id).ok) return
    focusNested({ id })
    showTool(id, editor.renderer(id) === 'viewport')
    if (compact) setCompactTool(id)
    setFull(undefined)
    browse(false)
  }
  const lastPending = useRef<string>(undefined)
  const nextPending = (widget = false) => {
    const changes = objects.filter(
      (t) => editor.hasPending(t.id) && (!widget || editor.renderer(t.id) === 'ui'),
    )
    if (!changes.length) return
    const index = changes.findIndex((t) => t.id === lastPending.current)
    const target = changes[(index + 1) % changes.length]
    lastPending.current = target.id
    reveal(target.id)
  }
  const frameTemplate = () => {
    const next = editor.activeTab.layout
    if (board && 'kind' in next && next.kind === 'canvas') {
      const added = next.children.slice(board.children.length)
      // Keep context when everything is readable. On a large canvas, show the
      // inserted objects instead of shrinking all their controls to thumbnails.
      if (added.length && detail(added[0], fitArea(editor.activeTab, next, area), area) === 'overview') {
        const view = fitTiles({ kind: 'canvas', children: added }, area)
        navigate(detail(added[0], view, area) === 'overview' ? centerOn(added[0], area) : view)
        return
      }
    }
    navigate(undefined)
  }
  const frameAdded = (id?: string) => {
    if (id) {
      showTool(id)
      setCompactTool(id)
    } else navigate(undefined)
  }
  const focusPanel = (target: EventTarget) => {
    if (!(target instanceof Element)) return
    const id = target.closest<HTMLElement>('[data-group]')?.dataset.group
    if (id) editor.focusTab(id)
  }
  const docking = useDocking(editor, transform, snap, !single, frameAdded)
  const add = (name: Kind, tab: boolean, version?: number) => {
    const result = tab
      ? editor.openToolTab(name, version)
      : editor.addTool(name, undefined, undefined, version)
    setAdding(false)
    if (!result.ok) return
    if (tab) freshPage(editor.activeTab.id)
    frameAdded(result.value)
  }
  const jump = (action: Jump, side: boolean) => {
    setQuick(undefined)
    const id = sheet.id
    if (action.kind === 'tool') {
      reveal(action.id)
      return
    }
    if (action.kind === 'tab') {
      if (side && action.id !== id) editor.tab({ kind: 'move', id: action.id, to: id, side: 'right' })
      else if (side) {
        const command = splitCommand(editor, id, 'right')
        if (editor.tab(command).ok && command.kind === 'new') freshPage(editor.activeTab.id)
      } else editor.tab({ kind: 'select', id: action.id })
    } else if (action.kind === 'open') add(action.tool, true, action.version)
    else
      switch (action.task) {
        case 'new':
        case 'copy':
          if (editor.tab({ kind: 'new', at: id, copy: action.task === 'copy' }).ok)
            freshPage(editor.activeTab.id)
          break
        case 'right':
        case 'below': {
          const command = splitCommand(editor, id, action.task === 'right' ? 'right' : 'bottom')
          if (editor.tab(command).ok && command.kind === 'new') freshPage(editor.activeTab.id)
          break
        }
        case 'join':
          editor.tab({ kind: 'join', id })
          break
        case 'maximize':
          toggleGroup(id)
          return
        case 'fit':
          navigate(undefined)
          break
        case 'explore':
          browse(true)
          return
        case 'add':
          setAdding(true)
          return
        case 'project':
          setProject(true)
          return
        case 'help':
          setHelp(true)
          return
      }
    focusSheet(editor.activeTab.id)
  }
  const navigation = { editor, nav: transform, navigate, size: area, title, reveal }
  const renderPage = (page: Sheet) => {
    const root = page.layout
    const board = 'kind' in root && root.kind === 'canvas' ? root : undefined
    const move = (next?: Navigation) => at(page.id, next)
    const size = sizeOf(page.id)
    const area: Pair = mini ? [size[0], Math.max(180, size[1] - 118)] : size
    const nav =
      positions[positionKey(page.id)] ?? (board ? fitArea(page, board, area) : { x: 0, y: 0, scale: 1 })
    const only = single && page.id === sheet.id ? single : undefined
    const authoring = !only && board && showsMaterialNodes(editor, page)
    const markers = authoring ? items[page.id] : undefined
    return (
      <>
        {small && !current && (
          <nav className="compact-nav">
            {scoped.objects.map((tool) => (
              <button
                key={tool.id}
                aria-pressed={single === tool}
                onClick={() => {
                  setCompactTool(tool.id)
                  spatial(false)
                }}
              >
                {title(tool.id)}
              </button>
            ))}
            <button aria-pressed={showSpatial} onClick={() => spatial(true)}>
              배치 보기
            </button>
          </nav>
        )}
        <div className="page-layout">
          <LayoutNode
            key={page.id}
            plane={
              authoring
                ? (props) => (
                    <Suspense fallback={null}>
                      <MaterialPlane
                        {...props}
                        editor={editor}
                        sheet={page.id}
                        report={reportItems}
                        tiles={board.children}
                      />
                    </Suspense>
                  )
                : undefined
            }
            editor={editor}
            grouped={grouped}
            insert={(path, position, pointer, view) => {
              editor.focusTab(page.id)
              setInsertion({
                sheet: page.id,
                revision: editor.layoutRevision,
                path,
                position,
                pointer,
                view,
              })
            }}
            sheet={page}
            slots={slots}
            focus={focus}
            title={title}
            path={[]}
            node={only ? { ref: only.id } : root}
            nav={board ? nav : undefined}
            navigate={move}
            snap={snap}
          />
          {board && (!!board.children.length || !!markers?.length) && !only && mini && (
            <MiniMap
              board={board}
              items={markers}
              {...navigation}
              nav={nav}
              navigate={move}
              size={size}
            />
          )}
        </div>
      </>
    )
  }
  return (
    <div
      className={'app' + (current ? ' fullscreen' : '') + (compact ? ' compact' : '')}
      inert={editor.leaving && !projects.profileFailure}
    >
      {!current && (
        <>
          <header>
            <div className="top-left">
              <button
                aria-label="프로젝트 메뉴"
                title="프로젝트 메뉴"
                className="brand"
                onClick={() => setProject(true)}
              >
                <img src={mark} alt="" />
                <span>Everlight</span>
                {room.inbox.length > 0 ? <i aria-label="새 변경 제안" /> : <ChevronDown />}
              </button>
              <ExplorerToggle projects={projects} />
              <ProjectActions projects={projects} />
              <ChevronRight className="crumb" />
              <div className="world-name" title={game.world.name}>
                {game.world.name}
                {worldChanged && <i aria-label="월드 변경됨" />}
              </div>
              <span className="bar" />
              <Button
                icon={Undo2}
                label="게임 실행 취소"
                disabled={!history.peek('undo') || editor.busy}
                onClick={() => void editor.travelGame('undo')}
              />
              <Button
                icon={Redo2}
                label="게임 다시 실행"
                disabled={!history.peek('redo') || editor.busy}
                onClick={() => void editor.travelGame('redo')}
              />
            </div>
            {!small && (
              <button className="quick-trigger" aria-label="탭과 명령 찾기" onClick={() => setQuick('')}>
                <Search />
                <span>탭과 명령 찾기</span>
                <kbd>{navigator.platform.startsWith('Mac') ? '⌘ P' : 'Ctrl P'}</kbd>
              </button>
            )}
            <div className="top-right">
              <input
                type="file"
                accept=".json,.yaml,.yml"
                aria-label="작업 공간 파일"
                hidden
                ref={file}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void openLayout(f)
                  e.currentTarget.value = ''
                }}
              />
              <Button
                label="캔버스 라이브러리"
                className="canvas-library-trigger"
                icon={PanelsTopLeft}
                text="캔버스"
                onClick={() => setLibrary(true)}
              />
              <Button
                label="삽입"
                text="삽입"
                icon={Plus}
                className="insert-trigger"
                onClick={() => setInsertion({ sheet: sheet.id, revision: editor.layoutRevision })}
              />
              <Button
                label="도구 추가"
                className="add-tool"
                icon={LayoutGrid}
                text="도구"
                onClick={() => setAdding(true)}
              />
              <Button label="배치 열기" icon={FolderOpen} onClick={() => file.current?.click()} />
              <Button
                label="배치 저장"
                data-dirty={layoutChanged || undefined}
                aria-description={layoutChanged ? '내보내지 않은 배치 변경이 있습니다' : undefined}
                title={layoutChanged ? '배치 저장 · 변경 있음' : '배치 저장'}
                icon={Download}
                text="배치 저장"
                onClick={saveBoard}
              />
              <Button
                className="primary"
                label="월드 저장"
                data-dirty={worldChanged || undefined}
                aria-description={worldChanged ? '저장하지 않은 월드 변경이 있습니다' : undefined}
                title={
                  projects.file
                    ? '원본 저장 · ' + projects.file.path
                    : worldChanged
                      ? '월드 저장 · 변경 있음'
                      : '월드 저장'
                }
                icon={Save}
                text={projects.saving ? '저장 중…' : '월드 저장'}
                onClick={() => void saveWorld()}
              />
            </div>
          </header>
        </>
      )}
      <div className="work-area">
        {projects.folder && !current && <Explorer projects={projects} folder={projects.folder} />}
        <main
          ref={frame}
          {...docking.handlers}
          onPointerDownCapture={(e) => {
            focusPanel(e.target)
            docking.handlers.onPointerDownCapture(e)
          }}
          onFocusCapture={(e) => focusPanel(e.target)}
        >
          {current ? (
            renderPage(sheet)
          ) : (
            <CanvasGroups
              editor={editor}
              search={() => setQuick('')}
              mode={groupView}
              toggleGroup={toggleGroup}
              fit={(id) => at(id)}
              reset={freshPage}
              resize={resize}
            >
              {renderPage}
            </CanvasGroups>
          )}
          <div hidden ref={parking} />
          {docking.overlay}
          {objects
            .filter((tool) => slots.placed(tool.id))
            .map((tool) =>
              createPortal(
                <ToolPanel
                  reveal={reveal}
                  sessions={sessions}
                  editor={editor}
                  scene={scene}
                  tool={tool}
                  full={current === tool}
                  options={() => setMenu(tool.id)}
                  maximize={() => setFull(current ? undefined : tool.id)}
                />,
                slots.hosts.get(tool.id)!,
                tool.id,
              ),
            )}
          <ProjectFeedback projects={projects} />
          {editor.error && !projects.error && !projects.external && (
            <div className="alert" role="alert">
              <AlertTriangle />
              <div>
                <strong>{editor.error.message ?? editor.error.code}</strong>
                <code>
                  {editor.error.code} · {editor.error.path.join('.')}
                </code>
              </div>
              <Button
                icon={X}
                label="오류 닫기"
                onClick={() => {
                  editor.error = undefined
                  editor.notify()
                }}
              />
            </div>
          )}
        </main>
      </div>
      {!current && (
        <footer>
          <div className="dock">
            {canPan && (
              <>
                <Button
                  label="축소"
                  icon={Minus}
                  onClick={() => navigate(zoom(transform, 0.85, size[0] / 2, size[1] / 2))}
                />
                <button
                  className="percent"
                  title="100%로 보기"
                  onClick={() =>
                    navigate(zoom(transform, 1 / transform.scale, size[0] / 2, size[1] / 2))
                  }
                >
                  {transform.scale < 0.005 ? '<1' : Math.round(transform.scale * 100)}%
                </button>
                <Button
                  label="확대"
                  icon={Plus}
                  onClick={() => navigate(zoom(transform, 1.18, size[0] / 2, size[1] / 2))}
                />
                <Button label="전체 배치 맞춤" icon={Maximize2} onClick={() => navigate(undefined)} />
                <span className="bar" />
                <Button
                  label="격자 스냅"
                  icon={Magnet}
                  aria-pressed={snap}
                  onClick={() => setPreferences({ ...preferences, snap: !snap })}
                />
                <Button
                  label="미니맵"
                  icon={MapIcon}
                  aria-pressed={mini}
                  onClick={() => setPreferences({ ...preferences, miniMap: !mini })}
                />
                <Button label="공간 탐색" icon={ScanSearch} onClick={() => browse(true)} />
                <span className="bar" />
              </>
            )}
            <div className="modes" role="group" aria-label="현재 캔버스의 도구 배치">
              {modes.map(([kind, label, icon]) => (
                <Button
                  key={kind}
                  label={label + ' 배치'}
                  title={'현재 캔버스의 도구를 ' + label + ' 배치로 정렬'}
                  icon={icon}
                  aria-pressed={mode === kind && !compact && 'kind' in layout}
                  onClick={() => choose(kind)}
                />
              ))}
            </div>
            <span className="bar" />
            <Layers3 className="layout-symbol" />
            <span className="caption">배치</span>
            <Button
              label="배치 실행 취소"
              icon={Undo2}
              disabled={!editor.canLayout('undo')}
              onClick={() => editor.travelLayout('undo')}
            />
            <Button
              label="배치 다시 실행"
              icon={Redo2}
              disabled={!editor.canLayout('redo')}
              onClick={() => editor.travelLayout('redo')}
            />
          </div>
          <div className="right-status">
            {editor.busy ? (
              <span role="status">적용 중…</span>
            ) : (
              !!editor.pendingCount && (
                <button
                  className="unsaved"
                  aria-label="미확정 변경 보기"
                  title="다음 미확정 도구로 이동"
                  onClick={() => nextPending()}
                >
                  미확정 {editor.pendingCount}
                </button>
              )
            )}
            {!!editor.unsavedWidgets && (
              <button
                className="unsaved"
                aria-label="미저장 UI 보기"
                title="미저장 UI로 이동"
                onClick={() => nextPending(true)}
              >
                UI 미저장 {editor.unsavedWidgets}
              </button>
            )}
            <span className="count">
              <Box />
              도구 {objects.length}
            </span>
            <span className="backend">
              <i />
              {backend ?? '연결 중'}
            </span>
            <Button label="단축키" icon={Keyboard} onClick={() => setHelp(true)} />
          </div>
        </footer>
      )}
      {quick !== undefined && (
        <QuickOpen
          editor={editor}
          view={groupView}
          initial={quick}
          close={() => setQuick(undefined)}
          title={title}
          choose={jump}
        />
      )}
      {candidate && (
        <PackageImport
          editor={editor}
          candidate={candidate}
          close={() => relink(undefined)}
          refit={() => {
            setFull(undefined)
            setPositions({})
            previous.current.clear()
            setMenu(undefined)
          }}
        />
      )}
      {project && (
        <Project
          {...{ editor, room, preferences, setPreferences, projects }}
          close={() => setProject(false)}
          refit={() => {
            setPositions({})
            previous.current.clear()
          }}
        />
      )}
      {library && (
        <CanvasDialog
          editor={editor}
          close={() => setLibrary(false)}
          opened={(id) => {
            if (id === sheet.id) frameTemplate()
            else freshPage(id)
            setFull(undefined)
            setCompactTool(undefined)
            setLibrary(false)
          }}
        />
      )}
      {inserting && (
        <InsertMenu
          editor={editor}
          request={inserting}
          close={() => setInsertion(undefined)}
          added={(id, template) => {
            setInsertion(undefined)
            setFull(undefined)
            setCompactTool(id)
            if (inserting.path?.length) return
            if (template) frameTemplate()
            else if (inserting.view && inserting.position) navigate(inserting.view)
            else if (id) showTool(id)
          }}
        />
      )}
      {adding && <AddTool editor={editor} add={add} close={() => setAdding(false)} />}
      {explore && <Navigator {...navigation} close={() => browse(false)} />}
      {selectedMenu && (
        <ToolMenu
          tool={selectedMenu}
          editor={editor}
          reframe={(id) => {
            setFull(undefined)
            frameAdded(id)
          }}
          close={() => setMenu(undefined)}
        />
      )}
      {help && (
        <Modal title="조작과 단축키" close={() => setHelp(false)}>
          <dl className="help">
            {[
              ['탭 검색 · 명령 검색', '⌘ / Ctrl + P · Shift 함께'],
              ['그룹 포커스', 'Alt + 1 ~ 9'],
              ['그룹 최대화 · 복원', 'Alt + Enter · Esc'],
              ['새 캔버스 · 이름 바꾸기', 'Alt + N · F2'],
              ['이전 탭 · 다음 탭', 'Alt + PageUp / PageDown'],
              ['탭 순서 이동', '탭에서 Alt + Shift + ← / →'],
              ['그룹 분할 · 아래로 분할', '⌘ / Ctrl + \\ · Shift 함께'],
              ['선언에서 줄로 이동', '⌘ / Ctrl + G'],
              ['장면 선택 · 카메라 회전', '클릭 · 드래그'],
              ['구조물 위치 편집', 'G · 축 드래그 또는 방향키'],
              ['이동 간격 1 m', 'Shift 10 m · Alt 0.1 m'],
              ['카메라 이동 · 위아래', 'W A S D · E Q'],
              ['경로 카메라 · 재생', 'F · Space'],
              ['빈 공간 이동 · 확대', '드래그 · 휠'],
              ['영역 선택', 'Shift + 빈 공간 드래그'],
              ['재질 함수 추가', '빈 곳 두 번 클릭 · Space'],
              ['호환 함수 추가', '출력에서 빈 곳으로 드래그'],
              ['노드 찾기 · 자동 배치', '재질 캔버스에서 ⌘ / Ctrl + F'],
              ['함수 연결 해제', '연결선 두 번 클릭'],
              ['도킹 · 분리', 'Shift + 제목 드래그'],
              ['도구 찾기', '⌘ / Ctrl + K'],
              ['캔버스 이동 · 맞춤', '방향키 · 0'],
              ['도구 확대 · 복귀', '제목 두 번 클릭 · Esc'],
              ['값 적용 · 취소', 'Enter · Esc'],
              ['게임 실행 취소', '⌘ / Ctrl + Z'],
              ['배치 실행 취소', '⌘ / Ctrl + Alt + Z'],
              ['다시 실행', 'Shift 함께 누르기'],
              ['월드 · 배치 저장', '⌘ / Ctrl + S · Shift + S'],
            ].map(([label, shortcut]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{shortcut}</dd>
              </div>
            ))}
          </dl>
        </Modal>
      )}
    </div>
  )
}
