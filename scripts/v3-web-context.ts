import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { VehicleStatus } from '../docs/features/semantic-spatial-interface/v3/web/VehicleStatus.js'
import { setup } from './v3-web-measure.js'
import { presentation } from 'everlight-engine/ui'
import { mountDOM, type UIItem, type UIEvent } from '@everlight/game-ui/dom'

const route = location.pathname.slice(1) as Parameters<typeof setup>[0]
let world = 'battle'
let attached = true,
  foreign = 0
const translated = document.body.appendChild(document.createElement('div'))
translated.className = 'vehicle-mount'
translated.style.width = '184px'
const caption = createRoot(translated)
flushSync(() =>
  caption.render(
    createElement(VehicleStatus, {
      title: 'Radaufhängungszustandsüberwachungsanzeige – 앞바퀴 현가장치 내구도 측정값',
      amount: { current: 75, max: 100, unit: 'durability' },
    }),
  ),
)
const channel = new BroadcastChannel('gear-Ada-1')
const store = presentation({ selected: 'shield-12', lang: 'ko' as 'ko' | 'en', revision: 0 })
function update(selected: string, lang = store.read().lang) {
  store.publish({ selected, lang, revision: store.read().revision + 1 })
}
const list = setup(route, (id) => {
  const origin = world
  queueMicrotask(() => {
    if (origin !== world) return
    update(id)
    if (attached) channel.postMessage({ world: origin, id })
    else list.change(store.read(), 1)
  })
})
list.change(store.read(), 1)
const off = store.subscribe(() => list.change(store.read(), 1))
channel.onmessage = ({ data }) => {
  if (!attached) return
  if (data.world === world) update(data.id)
  else foreign++
}
const detach = () => {
  attached = false
  channel.close()
  off()
}
const root = document.body.appendChild(document.createElement('aside'))
const events: UIEvent[] = []
const settings = mountDOM(root, { onEvent: (_, event) => events.push(event) })
const common = { kind: 'control' as const, width: 300, height: 40, x: 0, color: '#121212' }
const input: UIItem = {
  ...common,
  key: 'text',
  name: '검색',
  role: 'textbox',
  action: 'search',
  y: 0,
  value: '',
}
const action: UIItem = {
  ...common,
  key: 'action',
  name: '자세히',
  role: 'button',
  action: 'inspect',
  y: 45,
}
function show(item: UIItem) {
  settings.update({ width: 300, height: 90, items: [input, item] })
}
show(action)
Object.assign(window, {
  fixture: {
    detach,
    state: () => ({
      requests: list.requests(),
      foreign,
      selection: store.read().selected,
      subscriptions: store.subscribers,
      events,
      world,
      focus: (document.activeElement as HTMLElement).dataset.key,
      top: list.root.scrollTop,
    }),
    language: () => update(store.read().selected, 'en'),
    theme: () => show({ ...action, color: '#7198be' }),
    pad: () => show({ ...action, color: '#7198be', name: 'Inspect (A)' }),
    accept: () => {
      settings.pollPad([{ pressed: true }])
      settings.pollPad([{ pressed: true }])
      settings.pollPad([])
    },
    invalid: () => {
      try {
        show({ ...action, key: 'text' })
      } catch (e) {
        return (e as Error).message
      }
    },
    swap: () => {
      world = 'harbor'
      update('shield-20')
      show({ ...action, name: 'Inspect at harbor' })
    },
    close: () => {
      detach()
      caption.unmount()
      list.close()
      settings.dispose()
      return store.subscribers
    },
  },
})
