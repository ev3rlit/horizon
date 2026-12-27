import { createRoot } from 'react-dom/client'
import { prepare, mount } from '@everlight/editor/session'
import {
  defineTool,
  defineWidgetTool,
  widgetDocument,
  registerProjectTools,
} from '@everlight/editor/project'
import { durability, tools } from '@everlight/foundation/tools'
import { intervalEditor, relay } from '../../../examples/interface-v3/relay'
import '@everlight/editor/project.css'
import '../src/editor.css'
import '../src/groups.css'
import '../src/tools.css'
// Two hosts choose their own declarations, approved dependencies and editable paths.
const kit = registerProjectTools([
  defineWidgetTool({
    id: 'status',
    title: '상태 표시',
    document: widgetDocument(durability, {
      lock: { catalog: tools, releases: { everlight: '1.0' } },
      allowed: (command) => command.scope === 'definition' && command.path.at(-1) === 'label',
    }),
    sample: () => ({ read: () => ({ title: '내구도', amount: { current: 75, max: 100 } }) }),
    fields: [{ label: '동작 이름', path: ['body', 'children', 'inspect', 'inputs', 'label'] }],
  }),
  defineWidgetTool({
    id: 'interval',
    title: '기록 구간',
    document: widgetDocument(intervalEditor, {
      lock: { catalog: relay, releases: { relay: '1.0' } },
      allowed: (command) => command.scope === 'definition' && command.path.at(-1) === 'name',
    }),
    sample: () => ({ read: () => ({ record: 'A', revision: 1, start: 1, end: 4 }) }),
    height: 240,
    fields: [{ label: '적용 이름', path: ['body', 'children', 'apply', 'name'] }],
  }),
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
