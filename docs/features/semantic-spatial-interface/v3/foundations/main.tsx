import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { Demo } from './demo'

createRoot(document.getElementById('foundation-lab')!).render(React.createElement(Demo))
