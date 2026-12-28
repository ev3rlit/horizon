import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter/index.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import { Project } from './project'

const root = createRoot(document.getElementById('root')!)
root.render(<Project />)
window.addEventListener('pagehide', (e) => {
  if (!e.persisted) root.unmount()
})
