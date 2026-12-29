import { lazy, Suspense, useSyncExternalStore } from 'react'
import type { MaterialPanelName } from './panels/material'
import type { Editor } from './model/editor'
import { deskFor, observation, type MaterialDesk } from './material-desk'
import { Library } from './MaterialGraph'
import { Inspector, Layers, Extract } from './MaterialControls'
import { Declaration, Assets, Templates, Variant } from './MaterialAssets'
import { Climate, Paint, Resources } from './MaterialPaint'
import Preview from './MaterialPreview'
import Review from './MaterialReview'
import Exchange from './MaterialExchange'
import Model from './MaterialModel'
import './material.css'
import './material-side.css'

const YardWalk = lazy(() => import('./walk/Walk'))
function Content(props: { desk: MaterialDesk; mode: MaterialPanelName; id: string }) {
  const { desk, mode } = props
  switch (mode) {
    case 'assets':
      return <Assets desk={desk} />
    case 'docs':
    case 'library':
      return <Library desk={desk} docs={mode === 'docs'} />
    case 'inspector':
      return <Inspector desk={desk} />
    case 'declaration':
      return <Declaration desk={desk} />
    case 'stack':
    case 'tree':
    case 'dependencies':
      return <Layers {...props} />
    case 'extract':
      return <Extract desk={desk} />
    case 'variant':
      return <Variant desk={desk} />
    case 'resources':
      return <Resources desk={desk} />
    case 'paint':
      return <Paint desk={desk} />
    case 'game':
    case 'time':
      return <Climate {...props} />
    case 'stage':
    case 'slots':
    case 'light':
    case 'distance':
    case 'shape':
    case 'mapping':
    case 'uv':
      return <Model {...props} />
    case 'search':
    case 'quality':
    case 'bake':
    case 'export':
    case 'reference':
      return <Exchange {...props} />
    case 'assistant':
    case 'review':
    case 'profile':
    case 'plan':
    case 'issues':
    case 'cache':
    case 'history':
      return <Review {...props} />
    default:
      return <Preview {...props} />
  }
}
/** Workspace objects share a graph per editor. Each preview keeps its own pin and channel. */
export default function MaterialPanel({ editor, id }: { editor: Editor; id: string }) {
  const mode = editor.kind(id).slice('material-'.length) as MaterialPanelName
  const observe = [
    'preview',
    'node',
    'height',
    'channels',
    'stage',
    'tiling',
    'uv',
    'pixel',
    'compare',
    'light',
    'shape',
    'distance',
    'time',
  ].includes(mode)
  const props = editor.propertiesOf(id)
  const pin = observe && typeof props.asset === 'string' ? props.asset : ''
  const desk = observe ? observation(editor, id, pin) : deskFor(editor)
  useSyncExternalStore(desk.subscribe, desk.snapshot)
  if (mode === 'walk')
    return (
      <Suspense fallback={<p>안뜰을 여는 중…</p>}>
        <YardWalk desk={desk} />
      </Suspense>
    )
  const issue = desk.state.issues[0]
  const fault =
    mode === 'preview'
      ? desk.previewError
      : desk.message || issue?.message || issue?.code || desk.previewError
  return (
    <div className={'mt mt-' + mode + '-panel'} data-material={mode}>
      {(mode === 'library' || mode === 'assets') && <Templates desk={desk} />}
      {fault &&
        (desk.message ||
          ['library', 'inspector', 'issues', 'declaration', 'assets', 'extract', 'preview'].includes(
            mode,
          )) && (
          <button
            role="alert"
            className="mt-error"
            onClick={() => (desk.message ? desk.error('') : desk.open('issues'))}
          >
            {fault}
          </button>
        )}
      {observe && (desk.assets.length > 0 || pin) && (
        <select
          aria-label="관찰할 자산"
          value={pin}
          onChange={(e) =>
            editor.configurePanel(id, { ...props, asset: e.target.value, pin: '', port: '' })
          }
        >
          <option value="">작업 중인 선언 추적</option>
          {pin && !desk.assets.some((a) => a.path === pin) && (
            <option disabled value={pin}>
              누락 · {pin} · 현재 작업 표시 중
            </option>
          )}
          {desk.assets.map((a) => (
            <option key={a.path} value={a.path}>
              고정 · {a.path}
            </option>
          ))}
        </select>
      )}
      <Content key={pin} {...{ desk, mode, id }} />
    </div>
  )
}
