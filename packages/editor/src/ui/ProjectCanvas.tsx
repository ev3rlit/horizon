import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronDown,
  Copy,
  GripVertical,
  Maximize,
  Minus,
  Plus,
  Redo2,
  RotateCcw,
  Undo2,
  X,
} from 'lucide-react'
import { ProjectWorkspace } from '../model/project-canvas'
import { fit, screenToWorld, zoom, type Navigation } from '../model/spatial'
import { refs, type Pair } from '../model/workspace'
import { nameOf } from '../panels/recipes'
import { Slots } from './slots'
import { LayoutNode } from './Layout'
import { Button } from './controls'

type Props = {
  workspace: ProjectWorkspace
  leading?: ReactNode
  trailing?: ReactNode
  onSave?: (snapshot: ReturnType<ProjectWorkspace['exportLayout']>) => void
}

export function ProjectCanvas({ workspace, leading, trailing, onSave }: Props) {
  const desk = useSyncExternalStore(workspace.subscribe, workspace.read)
  const parking = useRef<HTMLDivElement>(null)
  const [slots] = useState(() => new Slots(parking))
  useSyncExternalStore(slots.subscribe, slots.snapshot)
  const area = useRef<HTMLDivElement>(null)
  const [size, resize] = useState<Pair>([1280, 720])
  const [manual, move] = useState<Navigation>()
  const [adding, menu] = useState(false)
  const [error, warn] = useState('')
  const { tools, canvas } = workspace
  const nav = manual ?? fit(canvas, size)
  const report = (error: unknown) =>
    warn(error instanceof Error ? error.message : '배치를 변경할 수 없습니다.')
  function run(action: () => void) {
    try {
      action()
    } catch (e) {
      report(e)
    }
  }
  useLayoutEffect(() => {
    const el = area.current!
    const observer = new ResizeObserver(() => resize([el.clientWidth, el.clientHeight]))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const last = useRef(desk)
  useEffect(() => {
    for (const id of slots.hosts.keys())
      if (!desk.workspace.objects.some((t) => t.id === id)) slots.hosts.delete(id)
    if (desk !== last.current && onSave) run(() => onSave(workspace.exportLayout()))
    last.current = desk
  }, [desk, workspace, slots, onSave])
  const layout = (changes: Parameters<ProjectWorkspace['layout']>[0]) =>
    run(() => workspace.layout(changes))
  const title = (id: string) => {
    const instance = desk.notes.tools.find((t) => t.id === id)!
    return tools.get(instance.kind, instance.version).definition.title
  }
  const magnify = (factor: number) => move(zoom(nav, factor, size[0] / 2, size[1] / 2))
  const center = ([w, h]: Pair): Pair =>
    screenToWorld(nav, (size[0] - w * nav.scale) / 2, (size[1] - h * nav.scale) / 2)
  return (
    <div
      className="project-canvas"
      onKeyDown={(e) => {
        if (e.key === 'Escape') menu(false)
      }}
    >
      <div ref={parking} hidden />
      <div className="project-toolbar">
        {leading}
        <div className="project-add">
          <button type="button" aria-expanded={adding} onClick={() => menu(!adding)}>
            <Plus />
            추가
            <ChevronDown />
          </button>
          {adding && (
            <div className="project-choices">
              {tools.definitions.map((def) => (
                <button
                  type="button"
                  key={nameOf(def)}
                  onClick={() => {
                    menu(false)
                    run(() => workspace.add(def.id, center(def.size), def.version))
                  }}
                >
                  {def.title}
                  {tools.get(def.id).definition.version !== def.version && ' v' + def.version}
                </button>
              ))}
            </div>
          )}
        </div>
        <Button
          label="배치 실행 취소"
          icon={Undo2}
          disabled={!workspace.can('undo')}
          onClick={() => workspace.travel('undo')}
        />
        <Button
          label="배치 다시 실행"
          icon={Redo2}
          disabled={!workspace.can('redo')}
          onClick={() => workspace.travel('redo')}
        />
        <Button
          label="기본 배치 복원"
          icon={RotateCcw}
          onClick={() => {
            workspace.reset()
            move(undefined)
          }}
        />
        <div className="project-zoom">
          <Button label="축소" icon={Minus} onClick={() => magnify(1 / 1.2)} />
          <button type="button" title="100%" onClick={() => magnify(1 / nav.scale)}>
            {Math.round(nav.scale * 100)}%
          </button>
          <Button label="확대" icon={Plus} onClick={() => magnify(1.2)} />
          <Button label="전체 보기" icon={Maximize} onClick={() => move(undefined)} />
        </div>
        {trailing}
      </div>
      <div ref={area} className="project-area" onPointerDownCapture={() => menu(false)}>
        <LayoutNode
          editor={{ layout, notes: desk.notes, report }}
          sheet={{ id: 'canvas-1', title: desk.workspace.id, layout: canvas }}
          grouped={false}
          keepMounted
          slots={slots}
          title={title}
          nav={nav}
          navigate={move}
          snap
          path={[]}
          node={canvas}
        />
        {desk.notes.tools.map(({ id, kind, version, properties }) => {
          if (!slots.placed(id)) return null
          const { definition, component: View, actions: Actions } = tools.get(kind, version)
          const tile = canvas.children.find((t) => refs(t.content).includes(id))!
          const direct = 'ref' in tile.content
          const props = {
            id,
            properties: properties ?? {},
            configure: (values: NonNullable<typeof properties>) =>
              run(() => workspace.configure(id, values)),
          }
          return createPortal(
            <div className="project-tool" data-tool={id} data-kind={kind} data-version={version}>
              <div className="project-heading">
                <button
                  data-move
                  type="button"
                  title="드래그 또는 방향키로 이동"
                  onKeyDown={(e) => {
                    if (!direct || !e.key.startsWith('Arrow')) return
                    e.preventDefault()
                    const step = e.shiftKey ? 32 : 8
                    const [x, y] = tile.position
                    layout([
                      {
                        kind: 'place',
                        id,
                        position: [
                          x + (e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0),
                          y + (e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0),
                        ],
                      },
                    ])
                  }}
                >
                  <GripVertical />
                  {definition.title}
                </button>
                {Actions && <Actions {...props} />}
                <Button
                  label="복제"
                  icon={Copy}
                  onClick={() =>
                    run(() => {
                      const [x, y] = tile.position
                      workspace.duplicate(id, [x + 36, y + 46], direct ? tile.size : definition.size)
                    })
                  }
                />
                <Button
                  label="제거"
                  icon={X}
                  disabled={desk.workspace.objects.length === 1}
                  onClick={() => layout([{ kind: 'close', id }])}
                />
              </div>
              <div className="project-body">
                <View {...props} />
              </div>
            </div>,
            slots.hosts.get(id)!,
            id,
          )
        })}
      </div>
      {error && (
        <div role="alert">
          {error}
          <Button label="오류 닫기" icon={X} onClick={() => warn('')} />
        </div>
      )}
    </div>
  )
}
