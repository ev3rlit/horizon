import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Box,
  Boxes,
  Braces,
  ChevronRight,
  Download,
  FileInput,
  Focus,
  FolderOpen,
  FolderInput,
  HelpCircle,
  ListTree,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer2,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Undo2,
  X,
} from 'lucide-react'
import mark from '../../../packages/editor/mark.svg'
import { ProjectEdits, slot, same, type Vehicle } from './project-edits'
import { loadPickup, projectTruck } from './declarative'
import { importLegacyPickup } from './migration'
import { packModelProject } from '../../../packages/engine/src/modeling/project-source'
import { keys, read as checked, type Values } from './parameters'
import { live, type Picked } from './live'
import { shots, type Shot } from './studio'
import { openSelection, openNative } from './project-files'
import { ModuleEditor } from './module-editor'
import { Inspector } from './inspector'
import './project.css'

const groups = [
  [
    '차체',
    [
      'bonnet',
      'nose',
      'lights',
      'side',
      'frontDoor',
      'rearDoor',
      'cab',
      'canopy',
      'wiper',
      'mirror',
      'cockpit',
      'cabin',
    ],
  ],
  [
    '적재함과 후면',
    ['deck', 'inside', 'bulkhead', 'quarter', 'liner', 'tub', 'hoop', 'gate', 'corner', 'step'],
  ],
  ['섀시와 휠', ['frame', 'suspension', 'axle', 'wheel']],
] as const
const views: Shot[] = ['head', 'front', 'side', 'rear', 'tail', 'box']
function download(content: string, name: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}
async function vehicle(text?: string) {
  const plan = await loadPickup(text)
  if (
    plan.source.root.id !== 'talus' ||
    Object.keys(plan.controls).length !== keys.length ||
    keys.some((k) => !Object.hasOwn(plan.controls, k))
  )
    throw Error('TALUS 차량 프로젝트를 선택하세요.')
  return projectTruck(plan, plan.source.root.values as Values)
}
type Opened = { model: Vehicle; saved?: string; message?: string }
async function openSaved(): Promise<Opened> {
  try {
    const saved = localStorage.getItem(slot)
    if (saved !== null) return { model: await vehicle(saved), saved }
  } catch {
    return {
      model: await vehicle(),
      message: '저장된 프로젝트를 열지 못했습니다. 기본 차량을 표시합니다.',
    }
  }
  return { model: await vehicle() }
}
function Tool({
  icon,
  label,
  disabled,
  run,
  text,
  active,
}: {
  icon: ReactNode
  label: string
  run: () => void
  disabled?: boolean
  text?: string
  active?: boolean
}) {
  return (
    <button disabled={disabled} onClick={run} title={label} aria-label={label} aria-pressed={active}>
      {icon}
      {text && <span>{text}</span>}
    </button>
  )
}
function Outline({
  names,
  selection,
  select,
}: {
  names: Map<string, string>
  selection?: Picked
  select: (key?: string) => void
}) {
  const known = new Set<string>(groups.flatMap(([, ids]) => [...ids]))
  const other = [...names.keys()].filter((id) => !known.has(id))
  const sections: ReadonlyArray<readonly [string, readonly string[]]> = other.length
    ? [...groups, ['추가 부품', other]]
    : groups
  return (
    <div className="tp-outline" role="tree" aria-label="모델 구성">
      <div className="tp-heading">
        <ListTree />
        모델 구성
      </div>
      <div className="tp-tree">
        <button role="treeitem" aria-selected={!selection} onClick={() => select()}>
          <Boxes />
          TALUS
        </button>
        {sections
          .filter(([, ids]) => ids.some((id) => names.has(id)))
          .map(([label, ids]) => (
            <details key={label} open>
              <summary>
                <ChevronRight />
                {label}
              </summary>
              {ids
                .filter((id) => names.has(id))
                .map((id) => (
                  <button
                    role="treeitem"
                    key={id}
                    aria-selected={selection?.id === id}
                    onClick={() => select(id)}
                    title={names.get(id)}
                  >
                    <Box />
                    <span>{names.get(id)}</span>
                  </button>
                ))}
            </details>
          ))}
      </div>
    </div>
  )
}
const api = new URLSearchParams(location.search).get('api') === 'webgpu' ? 'webgpu' : 'webgl2'

export function Project({ editor = false }: { editor?: boolean }) {
  const [initial, setInitial] = useState<Opened>()
  const [failure, setFailure] = useState('')
  useEffect(() => {
    let alive = true
    void openSaved().then(
      (next) => {
        if (alive) setInitial(next)
        else next.model.dispose()
      },
      (cause: unknown) => {
        if (alive) setFailure(cause instanceof Error ? cause.message : '프로젝트를 열 수 없습니다.')
      },
    )
    return () => {
      alive = false
    }
  }, [])
  if (!initial)
    return (
      <div className="tp-project">
        <div className="tp-loading" role={failure ? 'alert' : 'status'}>
          {failure || '차량 원본을 읽고 있습니다…'}
        </div>
      </div>
    )
  return <Workspace initial={initial} editor={editor} />
}
function Workspace({ initial, editor }: { initial: Opened; editor: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null),
    file = useRef<HTMLInputElement>(null)
  const scene = useRef<ReturnType<typeof live> | null>(null)
  const stored = useRef(initial.saved ?? null)
  const [saved, setSaved] = useState(
    initial.saved ? (initial.model.document.read().values as Values) : undefined,
  )
  const [migration, setMigration] = useState('')
  const [showSource, setShowSource] = useState(false)
  const [savedDefinitions, setSavedDefinitions] = useState(
    initial.model.document.read().source.contentId,
  )
  const [message, say] = useState(initial.message ?? '')
  const [error, fault] = useState('')
  const [adapter, setAdapter] = useState('')
  const [shot, setShot] = useState<Shot | undefined>('rear')
  const [selected, select] = useState<Picked>()
  const [matte, setMatte] = useState(true)
  const [wide, setWide] = useState(false)
  const [tree, setTree] = useState(editor && window.innerWidth >= 1140)
  const [help, setHelp] = useState(false)
  const [, refresh] = useState(0)
  const [imported, setImported] = useState(false)
  const [edits] = useState(
    () =>
      new ProjectEdits(
        initial.model,
        (request) => {
          scene.current?.set(request)
          refresh((n) => n + 1)
        },
        say,
      ),
  )
  useEffect(() => {
    const control = live(canvas.current!, api, edits, {
      ready: setAdapter,
      fault,
      select,
      camera: setShot,
      displayed: () => refresh((n) => n + 1),
    })
    scene.current = control
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('dialog')) return
      if (e.key === 'Escape') {
        edits.cancel()
        setHelp(false)
        setWide(false)
      }
      if (e.target instanceof HTMLInputElement && e.target.type === 'number') return
      if (e.metaKey || e.ctrlKey) {
        const k = e.key.toLowerCase()
        if (k === 'z' || k === 'y') {
          e.preventDefault()
          edits.travel(k === 'y' || e.shiftKey ? 'redo' : 'undo', e.timeStamp)
        }
        if (k === 's') {
          e.preventDefault()
          store()
        }
      }
    }
    const release = (e: Event) => edits.finish(e.timeStamp)
    const off = new AbortController()
    window.addEventListener('keydown', key, { signal: off.signal })
    window.addEventListener('pointerup', release, { signal: off.signal })
    window.addEventListener('blur', release, { signal: off.signal })
    return () => {
      off.abort()
      scene.current = null
      void control.stop()
    }
  }, [edits])
  useEffect(() => {
    if (!message) return
    const token = setTimeout(() => say(''), 3200)
    return () => clearTimeout(token)
  }, [message])
  const defaults = edits.defaults
  const p = edits.current,
    d = edits.state.preview?.dimensions ?? edits.state.model.dimensions,
    dirty = imported || edits.state.source.contentId !== savedDefinitions || !same(p, saved ?? defaults)
  const names = new Map<string, string>(
    edits.state.source.root.groups.map((group) => [group.id, group.title]),
  )
  function store() {
    try {
      const data = edits.serialize()
      if (localStorage.getItem(slot) !== stored.current) {
        say('다른 창에서 저장본을 변경했습니다. 새 파일로 내려받거나 저장본을 다시 여세요.')
        return
      }
      localStorage.setItem(slot, data)
      stored.current = data
      setSaved(edits.current)
      setSavedDefinitions(edits.state.source.contentId)
      setImported(false)
      say('이 브라우저에 저장했습니다. 다시 열 때 자동으로 불러옵니다.')
    } catch {
      say('브라우저에 저장하지 못했습니다. JSON 파일로 저장하세요.')
    }
  }
  function exportFile() {
    try {
      download(edits.serialize(), 'talus-' + edits.current.bedLength + '.model.json')
    } catch {
      say('확정된 프로젝트만 내려받을 수 있습니다. 치수를 확인하세요.')
    }
  }
  const token = useRef(0)
  async function replace(bytes: () => Promise<string>, name: string, fromStorage: boolean) {
    const id = ++token.current,
      before = edits.current
    const current = () => !!scene.current && id === token.current && edits.current === before
    try {
      let content = await bytes(),
        report = ''
      if (!current()) return
      if (!fromStorage && JSON.parse(content)?.kind === 'modeling.source') {
        if (
          !window.confirm(
            '구형 TALUS 치수를 6493ad43 템플릿에 적용할까요? 기존 파일은 그대로 유지됩니다.',
          )
        )
          return
        const template = await loadPickup()
        const result = checked(importLegacyPickup(content, template.source, '6493ad43'))
        report = JSON.stringify(result.report, null, 2)
        content = checked(packModelProject(result.source))
      }
      const next = await vehicle(content)
      if (!current()) {
        next.dispose()
        return
      }
      edits.replace(next)
      if (fromStorage) {
        stored.current = content
        setSaved(edits.current)
        setSavedDefinitions(edits.state.source.contentId)
      }
      setMigration(report)
      setImported(!fromStorage)
      choose()
      say(report ? '17개 치수를 이관했습니다. 새 파일로 저장하세요.' : name + ' 파일을 열었습니다.')
    } catch {
      if (current()) say('프로젝트 원본과 잠금표를 확인하세요. 기존 차량을 유지합니다.')
    }
  }
  function load() {
    void replace(
      async () => {
        const data = localStorage.getItem(slot)
        if (!data) throw Error()
        return data
      },
      '저장한 프로젝트',
      true,
    )
  }
  function read(files: File[]) {
    if (files.length)
      void replace(
        () => openSelection(files),
        files.length === 1 ? files[0].name : '선언 프로젝트',
        false,
      )
  }
  function openFolder() {
    const host = window.everlightProject
    if (editor && host) {
      void replace(() => openNative(host), '선언 프로젝트', false)
      return
    }
    const picker = document.createElement('input')
    picker.type = 'file'
    picker.webkitdirectory = true
    picker.multiple = true
    picker.onchange = () => read(Array.from(picker.files ?? []))
    picker.click()
  }
  function finish(clay: boolean) {
    setMatte(clay)
    scene.current?.finish(clay)
  }
  function choose(id?: string) {
    scene.current?.select(id)
    if (id) {
      setWide(false)
      if (window.innerWidth < 1140) setTree(false)
    }
  }
  return (
    <div
      className={'tp-project' + (editor ? ' tp-editor' : '') + (wide ? ' tp-wide' : '')}
      data-host={editor ? 'editor' : 'example'}
    >
      <div className="tp-toolbar" role="toolbar" aria-label="프로젝트">
        {editor ? (
          <a className="tp-brand" href="./?project=open" title="에디터 예제 목록">
            <img src={mark} alt="Everlight" />
            Everlight
          </a>
        ) : (
          <div className="tp-brand">
            <img src={mark} alt="Everlight" />
            Everlight
          </div>
        )}
        <span className="tp-divider" />
        <div className="tp-title">
          TALUS <span>{editor ? '픽업트럭' : 'Pickup'}</span>
          {dirty && <i title="저장되지 않은 변경" aria-label="저장되지 않은 변경" />}
        </div>
        <div className="tp-actions">
          <Tool
            icon={<Undo2 />}
            label="실행 취소"
            disabled={!edits.can('undo')}
            run={() => edits.travel('undo')}
          />
          <Tool
            icon={<Redo2 />}
            label="다시 실행"
            disabled={!edits.can('redo')}
            run={() => edits.travel('redo')}
          />
          <Tool
            icon={<RotateCcw />}
            label="기본값 복원"
            text="기본값"
            run={() => {
              edits.apply(defaults)
              choose()
            }}
          />
          <span className="tp-divider" />
          <Tool
            icon={<Braces />}
            label="모듈 원본 편집"
            text="원본"
            run={() => {
              edits.finish()
              setShowSource(true)
            }}
          />
          <Tool icon={<FolderOpen />} label="저장본 다시 열기" disabled={!saved} run={load} />
          <Tool icon={<FileInput />} label="JSON 파일 열기" run={() => file.current?.click()} />
          <Tool icon={<FolderInput />} label="선언 폴더 열기" run={openFolder} />
          <input
            type="file"
            multiple
            hidden
            accept="application/json,.json,.yaml"
            aria-label="TALUS 프로젝트"
            ref={file}
            onChange={(e) => {
              read(Array.from(e.target.files ?? []))
              e.target.value = ''
            }}
          />
          <Tool icon={<Download />} label="JSON 파일 저장" run={exportFile} />
          {migration && (
            <Tool
              icon={<Download />}
              label="이관 보고서 저장"
              text="이관 기록"
              run={() => download(migration, 'talus-migration.json')}
            />
          )}
          <button className="tp-save" onClick={store} aria-label="저장" title="이 브라우저에 저장">
            <Save />
            <span>저장</span>
          </button>
        </div>
      </div>
      {showSource && (
        <ModuleEditor
          edits={edits}
          selected={selected}
          close={() => setShowSource(false)}
          applied={() => {
            setShowSource(false)
            choose()
            say('모듈과 잠금표를 함께 적용했습니다.')
          }}
        />
      )}
      <div className="tp-work">
        {tree && !wide && <Outline names={names} selection={selected} select={choose} />}
        <div className="tp-stage">
          <canvas ref={canvas} tabIndex={0} aria-label="TALUS 실시간 3D 뷰포트" />
          <div className="tp-view-tools">
            {editor && !wide && (
              <Tool
                icon={<ListTree />}
                label="모델 구성 표시"
                active={tree}
                run={() => setTree(!tree)}
              />
            )}
            <div className="tp-choice" role="group" aria-label="마감">
              <button aria-pressed={matte} onClick={() => finish(true)}>
                <i />
                무광
              </button>
              <button aria-pressed={!matte} onClick={() => finish(false)}>
                <i />
                소재
              </button>
            </div>
            <Tool
              icon={wide ? <Minimize2 /> : <Maximize2 />}
              label={wide ? '패널 표시' : '뷰포트 확대'}
              run={() => setWide(!wide)}
            />
          </div>
          <div className="tp-zoom">
            <Tool icon={<Plus />} label="확대" run={() => scene.current?.zoom(-160)} />
            <Tool icon={<Minus />} label="축소" run={() => scene.current?.zoom(160)} />
            <Tool icon={<Focus />} label="시점 초기화" run={() => scene.current?.aim('rear')} />
          </div>
          <div className="tp-shots tp-choice" role="group" aria-label="카메라 시점">
            {views.map((key) => (
              <button key={key} aria-pressed={key === shot} onClick={() => scene.current?.aim(key)}>
                {shots[key].label}
              </button>
            ))}
          </div>
          {(!adapter || error) && (
            <div className="tp-loading" role={error ? 'alert' : 'status'}>
              {!error && <img src={mark} alt="" />}
              {error || '차량을 조립하고 있습니다…'}
            </div>
          )}
          {message && (
            <div role="status" className="tp-toast">
              {message}
            </div>
          )}
          {help && (
            <div className="tp-help">
              <div className="tp-row">
                뷰포트 조작
                <Tool icon={<X />} label="도움말 닫기" run={() => setHelp(false)} />
              </div>
              <dl>
                {[
                  ['회전', '드래그'],
                  ['이동', 'Shift + 드래그'],
                  ['확대 · 축소', '휠 또는 + / −'],
                  ['부품 선택', '클릭'],
                  ['유리 안쪽 선택', 'Alt + 클릭'],
                  ['시점 초기화', '더블 클릭'],
                  ['편집 취소', 'Esc'],
                  ['실행 취소', '⌘ / Ctrl + Z'],
                ].map(([title, value]) => (
                  <div key={title}>
                    <dt>{title}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
        {!wide && <Inspector edits={edits} editor={editor} selected={selected} clear={() => choose()} />}
      </div>
      <div className="tp-status">
        <span title={adapter} className="tp-adapter">
          <i data-state={error ? 'error' : adapter ? 'ready' : 'loading'} />
          {api === 'webgpu' ? 'WebGPU' : 'WebGL 2'}
        </span>
        <span className="tp-hint">
          <MousePointer2 />
          {edits.dragging
            ? '놓으면 상세 형상이 적용됩니다'
            : '드래그로 회전 · Shift로 이동 · 클릭으로 부품 선택'}
        </span>
        <div className="tp-dimensions">
          {[
            ['전장', d.length],
            ['축거', d.wheelbase],
            ['적재함', p.bedLength],
          ].map(([label, n]) => (
            <span key={label}>
              {label} <b>{n.toLocaleString('ko-KR')}</b> mm
            </span>
          ))}
        </div>
        <Tool icon={<HelpCircle />} label="조작 도움말" run={() => setHelp(!help)} />
      </div>
    </div>
  )
}
