import { createContext, useContext, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { ArrowLeft, Check, Lock, LockOpen, PanelsTopLeft, RotateCcw } from 'lucide-react'
import {
  defineTool,
  registerProjectTools,
  ProjectCanvas,
  ProjectWorkspace,
  projectDesk,
  restoreProjectDesk,
  type ToolProps,
  type Placement,
} from '@everlight/editor/project'
import { z } from 'zod'
import { resolveDesign, type Customization } from '../app/project'
import { DesignContext, useDesign } from '../entities/design'
import { catalog, samples, type SampleId } from './catalog'
import { Preview } from './Preview'

const Controls = createContext<{
  options: Customization
  set: Dispatch<SetStateAction<Customization>>
} | null>(null)
const choices = [
  ['outlined', '버튼', '기본', '윤곽선'],
  ['timetable', '출격', '승차권', '전광판'],
  ['strip', '능력치', '기록표', '분할형'],
] as const
const palette = ['#ffe337', '#72efc4', '#78c8ff', '#d8b1ff', '#ffa488']

function Inspector() {
  const { options, set } = useContext(Controls)!
  const design = useDesign()
  const color = String(design.tokens['--signal'])
  const radius = parseInt(String(design.tokens['--corner']))
  return (
    <div className="inspector">
      <div className="board-label">
        <span>디자인 토큰</span>
        <button aria-label="디자인 초기화" title="디자인 초기화" onClick={() => set({})}>
          <RotateCcw />
        </button>
      </div>
      <div className="board-field">
        강조색 <code>{color.toUpperCase()}</code>
      </div>
      <div className="palette">
        {palette.map((value) => (
          <button
            key={value}
            aria-label={value}
            aria-pressed={color === value}
            style={{ background: value }}
            onClick={() => set({ ...options, signal: value })}
          >
            {color === value && <Check />}
          </button>
        ))}
        <input
          type="color"
          aria-label="사용자 강조색"
          value={color}
          onChange={(e) => set({ ...options, signal: e.target.value })}
        />
      </div>
      <div className="board-field">
        모서리 <code>{radius} px</code>
      </div>
      <input
        type="range"
        min="0"
        max="22"
        aria-label="모서리"
        value={radius}
        onChange={(e) => set({ ...options, radius: +e.target.value })}
      />
      <div className="board-label">컴포넌트</div>
      {choices.map(([field, title, a, b]) => (
        <div key={field}>
          <div className="board-field">{title}</div>
          <div className="board-switch">
            {[a, b].map((name, i) => (
              <button
                key={name}
                aria-pressed={!!options[field] === !!i}
                onClick={() => set({ ...options, [field]: !!i })}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
      ))}
      <p>제목을 끌어 배치하세요. 자물쇠를 잠그면 원본 디자인을 유지합니다.</p>
    </div>
  )
}

const original = resolveDesign({})
function LockDesign({ properties, configure }: ToolProps) {
  const fixed = !!properties.fixed
  return (
    <button
      type="button"
      title="원본 디자인 고정"
      aria-label="원본 디자인 고정"
      aria-pressed={fixed}
      onClick={() => configure({ ...properties, fixed: !fixed })}
    >
      {fixed ? <Lock /> : <LockOpen />}
    </button>
  )
}
function sampleTool(id: SampleId) {
  const sample = catalog[id]
  return defineTool({
    id,
    title: sample.name,
    size: [sample.size[0], sample.size[1] + 36],
    properties: [{ id: 'fixed', type: 'boolean' }],
    actions: LockDesign,
    component: function SampleView({ properties }) {
      const design = useDesign()
      return <Preview sample={sample} design={properties.fixed ? original : design} />
    },
  })
}
const tools = registerProjectTools([
  ...samples.map(sampleTool),
  defineTool({ id: 'design', title: '디자인 설정', size: [274, 562], component: Inspector }),
])
const project = 'uidemo'
const inspector: Placement = { id: 'design-1', kind: 'design', position: [1168, 0] }
const initialDesk = projectDesk(project, tools, [
  ...(['lobby', 'dossier', 'ticket', 'stats', 'buttons'] as const).map((kind, i): Placement => ({
    id: kind + '-1',
    kind,
    position: [[0, 584, 0, 389, 777][i], i < 2 ? 0 : 382],
  })),
  inspector,
])
const key = 'everlight.uidemo.canvas.v2'
const legacy = z
  .array(
    z.object({
      id: z.int().positive(),
      kind: z.enum(samples),
      x: z.number(),
      y: z.number(),
      fixed: z.boolean().default(false),
    }),
  )
  .max(255)
function restore() {
  const saved = localStorage.getItem(key)
  if (saved) return restoreProjectDesk(tools, project, JSON.parse(saved))
  const old = localStorage.getItem('everlight.uidemo.canvas.v1')
  if (!old) return initialDesk
  return projectDesk(project, tools, [
    ...legacy.parse(JSON.parse(old)).map(({ id, kind, x, y, fixed }): Placement => ({
      id: 'legacy-' + id,
      kind,
      position: [x, y],
      properties: { fixed },
    })),
    inspector,
  ])
}
function open() {
  try {
    return { workspace: new ProjectWorkspace(tools, initialDesk, restore()) }
  } catch {
    return {
      workspace: new ProjectWorkspace(tools, initialDesk),
      warning: '배치를 읽지 못해 기본 배치를 열었습니다. 변경하면 새 배치를 저장합니다.',
    }
  }
}
function save(snapshot: ReturnType<ProjectWorkspace['exportLayout']>) {
  localStorage.setItem(key, JSON.stringify(snapshot))
}
export function Board({
  initial,
  apply,
  close,
}: {
  initial: Customization
  apply: (value: Customization) => boolean
  close: () => void
}) {
  const [options, set] = useState(initial)
  const design = useMemo(() => resolveDesign(options), [options])
  const [{ workspace, warning }] = useState(open)
  const [error, warn] = useState(warning)
  return (
    <div className="workbench">
      <Controls.Provider value={{ options, set }}>
        <DesignContext.Provider value={design}>
          <ProjectCanvas
            workspace={workspace}
            onSave={save}
            leading={
              <>
                <button
                  id="exitCanvas"
                  title="변경을 적용하지 않고 타이틀로"
                  aria-label="타이틀로"
                  onClick={close}
                >
                  <ArrowLeft />
                </button>
                <strong>
                  <PanelsTopLeft />
                  UI 캔버스
                </strong>
              </>
            }
            trailing={
              <button
                id="applyDesign"
                onClick={() => {
                  if (!apply(options)) warn('저장 공간을 확인하세요.')
                }}
              >
                <Check />
                게임에 적용
              </button>
            }
          />
        </DesignContext.Provider>
      </Controls.Provider>
      {error && (
        <button className="canvas-warning" onClick={() => warn(undefined)}>
          {error}
        </button>
      )}
    </div>
  )
}
