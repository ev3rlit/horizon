import { createRoot } from 'react-dom/client'
import { SpatialScan } from './project'
const root = createRoot(document.getElementById('root')!)
root.render(<SpatialScan />)
import.meta.hot?.dispose(() => root.unmount())
