import { createRoot } from 'react-dom/client'
import { Game } from './ui/app/Game'
import { createHost } from './ui/app/host'
import '@fontsource/cinzel/latin-600.css'
import '@fontsource/ibm-plex-mono/latin-600.css'
import './style.css'
import './rail.css'
import './dossier.css'
const root = createRoot(document.getElementById('root')!)
root.render(<Game host={createHost(window, undefined, true)} />)
if (import.meta.hot) import.meta.hot.dispose(() => root.unmount())
