import { createRoot } from 'react-dom/client'
import { prepare, mount } from '@everlight/editor/session'
import { defineTool, registerProjectTools } from '@everlight/editor/project'
import '../src/editor.css'
import '../src/groups.css'
import '../src/tools.css'
const kit = registerProjectTools([
  defineTool({
    id: 'counter',
    title: '계수기',
    properties: [{ id: 'count', type: 'number', min: 0 }],
    component: ({ id, properties, configure }) => {
      const count = Number(properties.count ?? 0)
      return (
        <button onClick={() => configure({ count: count + 1 })}>
          {id} · {count}
        </button>
      )
    },
  }),
])
const project = await prepare()
if (!project.ok) throw Error(project.error.code)
const dispose = mount(createRoot(document.getElementById('root')!), project.value, kit)
window.addEventListener('pagehide', dispose, { once: true })
