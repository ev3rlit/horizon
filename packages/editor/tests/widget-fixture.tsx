import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { presentation } from 'everlight-engine/ui'
import { durability, tools } from '@everlight/foundation/tools'
import {
  defineWidgetTool,
  widgetDocument,
  restoreWidgetDocument,
  registerProjectTools,
  projectDesk,
  restoreProjectDesk,
  ProjectWorkspace,
  ProjectCanvas,
} from '../src/project'
import '../src/project.css'

const host = document.getElementById('app')!
const root = createRoot(host)
const vehicle = (current: number) => ({
  title: '차량 A',
  amount: { current, max: 100, unit: 'durability' },
})
const sample = presentation(vehicle(75))
const config = { lock: { catalog: tools, releases: { everlight: '1.0' } }, allowed: () => true }
let source = widgetDocument(durability, config)
let workspace: ProjectWorkspace
function mount(saved?: unknown) {
  const doc = source
  const panel = defineWidgetTool({
    document: doc,
    id: 'durability',
    title: '상태 표시',
    sample: () => sample,
    fields: [{ label: '동작 이름', path: ['body', 'children', 'inspect', 'inputs', 'label'] }],
  })
  const tools = registerProjectTools([panel])
  const start = projectDesk('garage', tools, [{ id: 'left', kind: 'durability', position: [0, 0] }])
  workspace = new ProjectWorkspace(
    tools,
    start,
    saved ? restoreProjectDesk(tools, 'garage', saved) : undefined,
  )
  flushSync(() => root.render(<ProjectCanvas workspace={workspace} />))
}
mount()
Object.assign(window, {
  widgetFixture: {
    change() {
      sample.publish(vehicle(40))
    },
    save() {
      return JSON.parse(JSON.stringify({ layout: workspace.exportLayout(), document: source.save() }))
    },
    restore(input: { document: ReturnType<typeof source.save>; layout: unknown }) {
      flushSync(() => root.render(null))
      sample.publish(vehicle(50))
      source = restoreWidgetDocument(input.document, config)
      mount(input.layout)
    },
    dispose() {
      root.unmount()
      return sample.subscribers
    },
  },
})
