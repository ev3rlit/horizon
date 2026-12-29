import { createRoot } from 'react-dom/client'
import { useRef } from 'react'
import { Orbit, Columns2, FolderOpen, Globe, Layers } from 'lucide-react'
import type { EngineIssue } from '../../engine/src/result'
import { Button } from './ui/controls'
import { Failure } from './ui/Failure'
import mark from '../mark.svg'
import '@fontsource-variable/inter/index.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import './editor.css'
import './groups.css'
import './tools.css'
import './position.css'
import './authoring.css'
import './library.css'
import './composer.css'

function ChooseWorld({
  error,
  loading,
  fault,
}: {
  error?: EngineIssue
  loading?: boolean
  fault?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="project-open">
      <div>
        <img src={mark} alt="" />
        <h1>월드 열기</h1>
        <p>Everlight 월드 사본을 이 탭에서 편집합니다.</p>
        <input
          aria-label="프로젝트 월드 파일"
          ref={input}
          accept=".json,.yaml,.yml"
          type="file"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void launch(file)
            e.currentTarget.value = ''
          }}
        />
        <Button
          className="primary"
          icon={FolderOpen}
          label="월드 파일 선택"
          text={loading ? '확인 중…' : 'JSON · YAML 파일 선택'}
          disabled={loading}
          onClick={() => input.current?.click()}
        />
        <nav aria-label="에디터 예제">
          <a className="button" href="./">
            <Globe />
            Boreal 예제
          </a>
          <a className="button" href="./?sample=two-canvases">
            <Columns2 />두 캔버스 예제
          </a>
          <a className="button" href="./?sample=worlds">
            <Layers />
            멀티 월드
          </a>
          <a className="button" href="./?sample=material-walk">
            <Globe />
            비의 공방 · 재질 산책
          </a>
          <a className="button" href="./?sample=material-sphere">
            <Orbit />
            재질 미리보기
          </a>
          <a className="button" href="./?sample=materials">
            <Layers />
            머티리얼
          </a>
        </nav>
        {error && <Failure error={error} />}
        {fault && (
          <p role="alert" className="error">
            {fault}
          </p>
        )}
      </div>
    </div>
  )
}

const root = createRoot(document.getElementById('root')!)
let dispose = () => {}
let closed = false
let opening = false

async function launch(file?: File) {
  if (opening || closed) return
  opening = true
  if (file) root.render(<ChooseWorld loading />)
  try {
    if (!file && new URLSearchParams(location.search).get('sample') === 'worlds') {
      const worlds = await import('./live-world')
      if (!closed) dispose = worlds.mount(root)
      return
    }
    if (!file && new URLSearchParams(location.search).get('sample') === 'material-sphere') {
      const { default: Example } = await import('./MaterialSphere')
      document.title = '재질 미리보기 · Everlight'
      if (!closed)
        root.render(
          <Example
            edit={async (graph) => {
              if (opening || closed) return
              opening = true
              try {
                const session = await import('./session')
                const project = await session.prepare(undefined, graph)
                if (closed) return
                if (!project.ok) throw Error(project.error.message ?? project.error.code)
                history.replaceState(null, '', '?sample=materials')
                document.title = 'Everlight · 공간 에디터'
                dispose = session.mount(root, project.value)
              } catch (e) {
                root.render(<ChooseWorld fault={String(e)} />)
              } finally {
                opening = false
              }
            }}
          />,
        )
      return
    }
    const session = await import('./session')
    const project = await session.prepare(file)
    if (closed) return
    if (!project.ok) {
      root.render(<ChooseWorld error={project.error} />)
      return
    }
    dispose = session.mount(root, project.value)
  } catch (error) {
    if (!closed)
      root.render(
        <ChooseWorld fault={error instanceof Error ? error.message : '에디터를 열 수 없습니다.'} />,
      )
  } finally {
    opening = false
  }
}
if (new URLSearchParams(location.search).get('project') === 'open') root.render(<ChooseWorld />)
else void launch()

function shutdown() {
  if (closed) return
  closed = true
  window.removeEventListener('pagehide', leave)
  root.unmount()
  dispose()
}
function leave(event: PageTransitionEvent) {
  if (!event.persisted) shutdown()
}
window.addEventListener('pagehide', leave)
import.meta.hot?.dispose(shutdown)
