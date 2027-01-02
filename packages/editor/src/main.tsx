import { createRoot } from 'react-dom/client'
import { useRef } from 'react'
import { Columns2, FolderOpen, Globe, Layers, Orbit, Trees, Truck } from 'lucide-react'
import type { EngineIssue } from '../../engine/src/result'
import { Button } from './ui/controls'
import { Failure } from './ui/Failure'
import { liveModelId } from './live/models'
import { scanChoices } from '../../../examples/rendering/spatial-scan/choices'
import mark from '../mark.svg'
import '@fontsource-variable/inter/index.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import './editor.css'
import './groups.css'
import './tools.css'
import './position.css'
import './authoring.css'
import './library.css'

const liveMeta = document.querySelector<HTMLMetaElement>('meta[name="everlight-live"]')
const liveProfile = liveMeta?.content
const liveModel = liveModelId(liveMeta?.dataset.model)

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
          <a className="button" href="./?sample=motion-deformation">
            <Layers /> 모션·리깅·형상 변형
          </a>
          <a className="button" href="./?sample=worlds">
            <Layers />
            멀티 월드
          </a>
          <a className="button" href="./continuous.html">
            <Columns2 /> 연속 월드 저작
          </a>
          <a className="button" href="./?sample=continuous-widget">
            <Columns2 /> 위젯 변경 검토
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
          <a className="button" href="./?project=cinematic">
            <Columns2 />
            시네마틱 편집
          </a>
          <a className="button" href="./?sample=semantic-input">
            <Layers /> 입력 매핑 편집기
          </a>
          <a className="button" href="./?sample=red-mesa">
            <Globe />
            TALUS · 붉은 고원
          </a>
          <a className="button" href="./?sample=wilderness">
            <Trees /> VAST WILDERNESS
          </a>
          <a className="button" href="./?sample=seoul-night">
            <Globe /> 서울의 밤
          </a>
          <a className="button" href="./?sample=radiance-band">
            <Layers /> 복사휘도 · 두 창
          </a>
          <a className="button" href="./?sample=basalt">
            <Globe /> BASALT REACH
          </a>
          <a className="button" href="./?sample=copperbend">
            <Trees /> COPPERBEND
          </a>
          {liveProfile && (
            <a className="button" href="./?sample=live-canvas">
              <Truck /> {liveModel.toUpperCase()} · Live Canvas
            </a>
          )}
          {liveProfile === 'editor-game' && (
            <a className="button" href="./?sample=live-editor">
              <Layers /> Live Runtime
            </a>
          )}
          <a className="button" href="./?sample=pickup">
            <Truck />
            TALUS 픽업트럭
          </a>
          <a className="button" href="./?sample=spatial-fui">
            <Layers /> Spatial FUI
          </a>
          {scanChoices.map((shot, i) => (
            <a
              key={shot.id}
              className="button"
              href={`./?sample=spatial-scan&view=${i + 1}&observation=${shot.observation}&renderer=virtual&play=1`}
            >
              <Layers /> 공간 스캔 · {shot.title}
            </a>
          ))}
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
    const query = file ? undefined : new URLSearchParams(location.search)
    if (query?.get('project') === 'cinematic') {
      const { CinematicEditor } = await import('./cinematic')
      if (!closed) root.render(<CinematicEditor />)
      return
    }
    const sample = query?.get('sample')
    if (sample === 'continuous-widget') {
      const { WidgetReview } = await import('./continuous/WidgetReview')
      if (!closed) root.render(<WidgetReview />)
      return
    }
    if (sample === 'continuous' && !location.pathname.endsWith('/continuous.html')) {
      location.replace('./continuous.html' + location.search)
      return
    }
    if (location.pathname.endsWith('/continuous.html')) {
      const { Authoring } = await import('./continuous/Authoring')
      if (!closed) {
        document.title = '연속 월드 저작 · Everlight'
        root.render(<Authoring />)
      }
      return
    }
    if (sample === 'semantic-input') {
      const { InputEditor } = await import('./semantic-input')
      if (!closed) {
        document.title = '입력 매핑 편집기 · Everlight'
        root.render(<InputEditor />)
      }
      return
    }
    if (sample === 'live-canvas' || sample === 'live-editor') {
      if (!liveProfile || (sample === 'live-editor' && liveProfile !== 'editor-game')) {
        const command = sample === 'live-canvas' ? 'live:canvas' : 'live:editor'
        root.render(
          <ChooseWorld
            fault={'저장소에서 npm run ' + command + ' 명령을 실행하고 출력된 주소를 여세요.'}
          />,
        )
        return
      }
      document.title =
        sample === 'live-canvas' ? liveModel.toUpperCase() + ' · Live Canvas' : 'Everlight Live Runtime'
      const { LiveWorkspace } = await import('./live/workspace')
      if (!closed) root.render(<LiveWorkspace spectator={sample === 'live-canvas'} model={liveModel} />)
      return
    }
    if (sample === 'red-mesa') {
      const { Project } = await import('../../../examples/procedural-world/red-mesa/project')
      if (!closed) {
        document.title = 'TALUS · 붉은 고원 · Everlight 에디터'
        root.render(<Project editor />)
      }
      return
    }
    if (sample === 'spatial-scan') {
      const { SpatialScan } = await import('../../../examples/rendering/spatial-scan/project')
      if (!closed) {
        document.title = 'Spatial Scan · Everlight'
        root.render(<SpatialScan editor />)
      }
      return
    }
    if (sample === 'spatial-fui') {
      const { SpatialFui } = await import('../../../examples/rendering/spatial-fui/project')
      if (!closed) {
        document.title = 'Spatial FUI · Everlight'
        root.render(<SpatialFui editor />)
      }
      return
    }
    if (sample === 'wilderness') {
      const { openMeadow } = await import('../../../examples/rendering/meadow/editor')
      if (!closed) dispose = await openMeadow(document.getElementById('root')!)
      return
    }
    if (sample === 'copperbend') {
      const { openCopperbend } = await import('../../../examples/rendering/copperbend/viewer')
      if (!closed) {
        document.title = 'COPPERBEND · Everlight 에디터'
        dispose = await openCopperbend(document.getElementById('root')!)
        if (closed) dispose()
      }
      return
    }
    if (sample === 'seoul-night') {
      const { openSeoul } = await import('../../../examples/rendering/seoul-night/viewer')
      if (!closed) {
        dispose = await openSeoul(document.getElementById('root')!, true)
        if (closed) dispose()
      }
      return
    }
    if (sample === 'radiance-band') {
      const { openBand } = await import('../../../examples/rendering/radiance-band/viewer')
      if (!closed) {
        dispose = await openBand(document.getElementById('root')!, true)
        if (closed) dispose()
      }
      return
    }
    if (sample === 'basalt') {
      const { openBasalt } = await import('../../../examples/rendering/basalt/editor')
      if (!closed) dispose = await openBasalt(document.getElementById('root')!)
      return
    }
    if (sample === 'pickup') {
      const { Project } = await import('../../../examples/procedural-modeling/pickup/project')
      if (!closed) {
        document.title = 'TALUS 픽업트럭 · Everlight 에디터'
        root.render(<Project editor />)
      }
      return
    }
    if (sample === 'worlds') {
      const worlds = await import('./live-world')
      if (!closed) dispose = worlds.mount(root)
      return
    }
    if (sample === 'material-sphere') {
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
