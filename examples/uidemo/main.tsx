import { createRoot } from 'react-dom/client'
import { Game } from './ui/app/Game'
import { createHost } from './ui/app/host'
import { Board } from './ui/canvas/Board'
import { DesignContext } from './ui/entities/design'
import { customization, resolveDesign, type Customization } from './ui/app/project'
import '@fontsource/cinzel/latin-600.css'
import '@fontsource/ibm-plex-mono/latin-600.css'
import './style.css'
import './rail.css'
import './dossier.css'
import '@everlight/editor/project.css'
import './ui/canvas/board.css'

const root = createRoot(document.getElementById('root')!)
const key = 'everlight.uidemo.design.v1'
function read(): Customization {
  try {
    return customization.parse(JSON.parse(localStorage.getItem(key) ?? '{}'))
  } catch {
    return {}
  }
}
function close() {
  history.replaceState(null, '', location.href.split('#')[0])
  mount()
}
function apply(value: Customization) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    return false
  }
  close()
  return true
}
let showingCanvas: boolean | undefined
function mount() {
  const canvas = location.hash === '#canvas'
  if (showingCanvas === canvas) return
  showingCanvas = canvas
  const options = read()
  root.render(
    canvas ? (
      <Board initial={options} apply={apply} close={close} />
    ) : (
      <DesignContext.Provider value={resolveDesign(options)}>
        <Game
          host={createHost(window, undefined, true)}
          openCanvas={() => {
            location.hash = 'canvas'
          }}
        />
      </DesignContext.Provider>
    ),
  )
}
mount()
window.addEventListener('hashchange', mount)
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    window.removeEventListener('hashchange', mount)
    root.unmount()
  })
