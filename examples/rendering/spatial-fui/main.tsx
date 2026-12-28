import { createRoot } from 'react-dom/client'
import { SpatialFui } from './project'
const root = createRoot(document.getElementById('root')!)
root.render(<SpatialFui />)
import.meta.hot?.dispose(() => root.unmount())
