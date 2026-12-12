import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ThreeRenderer } from '../three/renderer'
import { launch } from '../host/platform'
import { Studio } from './controller'
import '@fontsource-variable/inter/index.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import './studio.css'

// React replaces the panels during Fast Refresh. Keep GPU ownership and the
// live canvas outside the component tree so the render loop stays intact.
const root = createRoot(document.getElementById('root')!)
const surface = document.querySelector('canvas')!
const main = document.querySelector('main')!
let studio: Studio | undefined
let failure = ''
function refresh() {
  main.className = studio?.focus ? 'focus' : studio?.inspector && studio.engine.world ? 'inspect' : ''
  if (studio?.engine.world) document.title = 'Astra Studio · ' + studio.engine.world.name
  root.render(<App s={studio} failure={failure} />)
}
refresh()
try {
  const renderer = await ThreeRenderer.create(surface, launch.has('gl'))
  studio = new Studio(surface, renderer, refresh)
  window.addEventListener('dragover', (e) => e.preventDefault())
  window.addEventListener('drop', (e) => {
    e.preventDefault()
    const file = e.dataTransfer?.files[0]
    if (file) void studio?.importFile(file)
  })
} catch (e) {
  failure =
    '렌더러를 시작하지 못했습니다. WebGPU 또는 WebGL 2 지원과 드라이버를 확인하세요.\n' +
    (e as Error).message
}
refresh()
