import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { createElement } from 'react'
import {
  mountDOM,
  listWindow,
  ownsDOMInput,
  type UIFrame,
  type UIItem,
  type UIOptions,
  type UIEvent,
} from '../packages/game-ui/src/dom.js'
import { mountCanvas } from '../packages/game-ui/src/canvas-v3.js'
import { InterfaceView } from '../packages/game-ui/src/react-dom.js'
import { VehicleStatus } from '../docs/features/semantic-spatial-interface/v3/web/VehicleStatus.js'

const at = (id: string) => document.getElementById(id)!
let next = 1
const events: Array<{ host: string; action: string; event: UIEvent }> = []
const options = (host: string): UIOptions => ({
  label: host,
  onEvent(action, event) {
    events.push({ host, action, event })
  },
})
const dom = mountDOM(at('dom'), options('dom'))
const canvas = mountCanvas(at('canvas') as HTMLCanvasElement, options('canvas'))
const react = createRoot(at('react'))
const viewOptions = options('react')
const web = createRoot(at('web'))
let leaked = 0
for (const name of ['pointerdown', 'pointerup', 'click', 'keydown', 'keyup'])
  window.addEventListener(name, (e) => {
    if (ownsDOMInput(e)) leaked++
  })
const common = { x: 8, width: 286, height: 34, kind: 'control' as const, color: '#131313' }
const fields: UIItem[] = [
  {
    ...common,
    key: 'volume',
    role: 'slider',
    name: '밝기',
    value: 40,
    min: 0,
    max: 100,
    action: 'light',
    y: 4,
  },
  { ...common, key: 'text', role: 'textbox', name: '운전자', value: '', action: 'edit', y: 44 },
  { ...common, key: 'buy', role: 'button', name: '두 개 구매', value: 2, action: 'buy', y: 84 },
  {
    ...common,
    key: 'assist',
    role: 'checkbox',
    name: '방향 표시',
    value: true,
    action: 'assist',
    y: 124,
  },
  {
    ...common,
    key: 'locale',
    role: 'combobox',
    name: '언어',
    value: 'ko',
    action: 'locale',
    y: 164,
    choices: [
      { label: '한국어', value: 'ko' },
      { label: 'English', value: 'en' },
    ],
  },
  { ...common, key: 'amount', role: 'meter', name: '내구도', value: 75, min: 0, max: 100, y: 204 },
  {
    key: 'back',
    kind: 'rect',
    x: 4,
    y: 248,
    width: 300,
    height: 22,
    color: '#4080a0',
    clip: [4, 248, 280, 22],
  },
  {
    key: 'mark',
    kind: 'icon',
    x: 290,
    y: 248,
    width: 14,
    height: 22,
    color: '#00ffff',
    points: [
      [290, 248],
      [304, 259],
      [290, 270],
    ],
  },
  {
    key: 'label',
    kind: 'text',
    x: 5,
    y: 275,
    width: 270,
    height: 24,
    color: '#454545',
    font: '15px sans-serif',
    text: '가나다',
    baseline: 293,
  },
]
const dialog: UIItem[] = [
  { ...common, key: 'confirm', role: 'dialog', name: '확인', action: 'close', y: 0, height: 128 },
  { ...common, key: 'accept', role: 'button', name: '승인', action: 'ok', modal: 'confirm', y: 45 },
]
const frame: UIFrame = { width: 310, height: 300, items: fields }
dom.update(frame)
canvas.update(frame)
flushSync(() => react.render(createElement(InterfaceView, { frame, options: viewOptions })))
flushSync(() =>
  web.render(
    createElement(VehicleStatus, {
      title: '차량 A',
      amount: { unit: 'durability', current: 75, max: 100 },
      onInspect() {
        next++
      },
    }),
  ),
)
const rows = Array.from({ length: 100 }, (_, i) => ({ key: 'shield-' + i, generation: 1 }))
const list = listWindow<(typeof rows)[number], string>()
list.update(rows)
const bag = mountDOM(at('bag'), options('bag'))
let keys = rows.map((row) => row.key)
function show() {
  const f = list.window(
    keys,
    { width: 300, height: 180, rowHeight: 36, scrollTop: at('bag').scrollTop },
    (row, selected, draft) => ({
      ...common,
      action: 'move',
      name: row.key + (selected ? ' ★' : '') + (draft ?? ''),
      role: 'button',
      draggable: true,
    }),
  )
  bag.update(f)
}
at('bag').addEventListener('scroll', show)
show()
const environment = {
  events,
  dom,
  bag,
  render(buy: Partial<UIItem> = {}, modal = false) {
    const items = fields.map((x) => (x.key === 'buy' ? { ...x, ...buy } : x))
    dom.update({ ...frame, items: modal ? items.concat(dialog) : items })
  },
  get leaked() {
    return leaked
  },
  get count() {
    return next
  },
  reorder() {
    keys.reverse()
    show()
  },
  select(key: string) {
    list.select(key)
    list.edit(key, '*')
    show()
  },
  remove(key: string) {
    keys = keys.filter((k) => k !== key)
    list.update(rows.filter((r) => keys.includes(r.key)))
    show()
  },
  dispose() {
    at('bag').removeEventListener('scroll', show)
    list.clear()
    bag.dispose()
    react.unmount()
    web.unmount()
    dom.dispose()
    canvas.dispose()
  },
}
Object.assign(window, { sample: environment })
