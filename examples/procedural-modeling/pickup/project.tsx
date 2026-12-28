import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Box,
  Boxes,
  ChevronRight,
  Download,
  FileInput,
  Focus,
  FolderOpen,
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
import { Edits, save, reopen, parse, serialize, same } from './edits'
import { defaults, layout, type Values } from './parameters'
import { live, type Picked } from './live'
import { shots, type Shot } from './studio'
import { sections } from './truck'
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
const names = new Map([...sections.map((s) => [s.id, s.title] as const), ['deck', '적재함 바닥']])
function openSaved() {
  try {
    return { saved: reopen(localStorage) }
  } catch {
    return { message: '저장된 프로젝트를 열지 못했습니다. 기본 차량을 표시합니다.' }
  }
}
function download(p: Values) {
  const url = URL.createObjectURL(new Blob([serialize(p)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'talus-' + p.bedLength + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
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
function Outline({ selection, select }: { selection?: Picked; select: (key?: string) => void }) {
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
        {groups.map(([label, ids]) => (
          <details key={label} open>
            <summary>
              <ChevronRight />
              {label}
            </summary>
            {ids.map((id) => (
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
  const canvas = useRef<HTMLCanvasElement>(null),
    file = useRef<HTMLInputElement>(null)
  const scene = useRef<ReturnType<typeof live> | null>(null)
  const [initial] = useState(openSaved)
  const [saved, setSaved] = useState(initial.saved)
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
  const [edits] = useState(
    () =>
      new Edits((request) => {
        scene.current?.set(request)
        refresh((n) => n + 1)
      }, initial.saved),
  )
  useEffect(() => {
    const control = live(canvas.current!, api, edits.current, {
      ready: setAdapter,
      fault,
      select,
      camera: setShot,
    })
    scene.current = control
    const key = (e: KeyboardEvent) => {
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
  const p = edits.current,
    d = layout(p),
    dirty = !same(p, saved ?? defaults)
  function store() {
    try {
      edits.finish()
      save(localStorage, edits.current)
      setSaved(edits.current)
      say('이 브라우저에 저장했습니다. 다시 열 때 자동으로 불러옵니다.')
    } catch {
      say('브라우저에 저장하지 못했습니다. JSON 파일로 저장하세요.')
    }
  }
  function load() {
    try {
      const values = reopen(localStorage)
      if (values) {
        edits.apply(values)
        setSaved(values)
        say('저장한 치수를 불러왔습니다.')
      }
    } catch {
      say('저장한 파일을 읽을 수 없습니다.')
    }
  }
  const token = useRef(0)
  async function read(f: File) {
    const id = ++token.current
    const before = edits.current
    try {
      const incoming = parse(await f.text())
      if (!scene.current || id !== token.current || edits.current !== before) return
      edits.apply(incoming)
      say(f.name + ' 파일을 열었습니다.')
    } catch {
      say('TALUS 프로젝트 파일을 확인하세요. 기존 치수를 유지합니다.')
    }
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
          <Tool icon={<FolderOpen />} label="저장본 다시 열기" disabled={!saved} run={load} />
          <Tool icon={<FileInput />} label="JSON 파일 열기" run={() => file.current?.click()} />
          <input
            type="file"
            hidden
            accept="application/json,.json"
            aria-label="TALUS 프로젝트"
            ref={file}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void read(f)
              e.target.value = ''
            }}
          />
          <Tool icon={<Download />} label="JSON 파일 저장" run={() => download(p)} />
          <button className="tp-save" onClick={store} aria-label="저장" title="이 브라우저에 저장">
            <Save />
            <span>저장</span>
          </button>
        </div>
      </div>
      <div className="tp-work">
        {tree && !wide && <Outline selection={selected} select={choose} />}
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
