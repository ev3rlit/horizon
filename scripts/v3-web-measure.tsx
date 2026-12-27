/** @jsxImportSource everlight-engine/ui */
import { presentation, ui } from 'everlight-engine/ui'
import { EngineFault, type Result } from 'everlight-engine/result'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { InterfaceView } from '@everlight/game-ui/react-dom'
import { mountDOM, type UIFrame, type UIOptions } from '@everlight/game-ui/dom'
import { layoutFrame, forwardInput } from '@everlight/game-ui/portable'

function value<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message)
}
const equipment = ui.define({
  kind: 'widget',
  id: 'equipment',
  version: 1,
  inputs: { items: { type: 'list' } },
  outputs: { choose: { type: 'record' } },
  body: ui.repeat(
    'bag',
    { items: ui.input('items'), keyBy: ui.item('id'), layout: ui.distribute('block') },
    ui.control('choose', {
      role: 'button',
      name: ui.item('label'),
      outputs: { activate: ui.emit('choose', { id: ui.item('id') }) },
    }),
  ),
})
type Snapshot = { revision: number; selected: string; lang: 'ko' | 'en' }
type Route = 'React' | 'JSX' | 'function'
const routes: Route[] = ['React', 'JSX', 'function']
export function setup(route: Route, select: (id: string) => void) {
  const root = document.body.appendChild(document.createElement('section'))
  root.style.cssText = 'height:180px;width:340px;overflow:auto;display:inline-block'
  const ref = ui.ref('gear', 'equipment', 1)
  const inputs = { items: ui.input('items') },
    outputs = { choose: ui.emit('choose') }
  const body =
    route === 'JSX' ? (
      <ui.Use key="list" refId={ref} inputs={inputs} outputs={outputs} />
    ) : (
      ui.use('list', ref, inputs, outputs)
    )
  const plan = value(
    ui.compile(
      ui.define({
        kind: 'widget',
        id: 'inventory',
        version: 1,
        inputs: equipment.inputs,
        outputs: equipment.outputs,
        body,
      }),
      { gear: [equipment] },
    ),
  )
  const rows = Array.from({ length: 100 }, (_, i) => ({ id: 'shield-' + (i + 1), label: '' }))
  function fill(snapshot: Snapshot, quantity: number) {
    for (const [index, row] of rows.entries())
      row.label =
        (row.id === snapshot.selected ? '✓ ' : '') +
        (snapshot.lang === 'ko' ? '방패 ' : 'Shield ') +
        (index + 1) +
        ' × ' +
        (index === 49 ? quantity : 1)
  }
  fill({ revision: 0, selected: 'shield-7', lang: 'ko' }, 1)
  const session = value(
    value(
      plan.prepare(
        {
          inputs: { items: rows },
          emit(port, args) {
            if (port === 'choose') select(String(args.id))
          },
        },
        { mode: 'sample' },
      ),
    ).commit(),
  )
  const options: UIOptions = {
    onEvent: (action, event) => {
      value(forwardInput(session, action, event))
    },
  }
  const react = route === 'React' ? createRoot(root) : undefined
  const dom = react ? undefined : mountDOM(root, options)
  function render(frame: UIFrame) {
    if (react) flushSync(() => react.render(createElement(InterfaceView, { frame, options })))
    else dom!.update(frame)
  }
  render(layoutFrame(session.read(), 320, 3600))
  const buttons = () => Array.from(root.querySelectorAll('button'))
  check(buttons().length === 100, 'inventory count')
  return {
    root,
    buttons,
    requests: () => session.inspect().requests,
    change(snapshot: Snapshot, quantity: number) {
      fill(snapshot, quantity)
      value(session.update({ items: rows }))
      render(layoutFrame(session.read(), 320, 3600))
    },
    close() {
      react?.unmount()
      dom?.dispose()
      session.dispose()
      root.remove()
    },
  }
}
function measure(warmup: number, count: number) {
  const store = presentation<Snapshot>({ revision: 0, selected: 'shield-7', lang: 'ko' })
  const hosts = routes.map((route) =>
    setup(route, (id) => {
      const prev = store.read()
      store.publish({ ...prev, revision: prev.revision + 1, selected: id })
    }),
  )
  const samples: Record<string, number[]> = {}
  const replacements: Record<string, number> = {}
  for (const [index, host] of hosts.entries()) {
    const route = routes[index]!
    const initial = host.buttons()
    const focus = initial[49]!
    focus.focus()
    host.root.scrollTop = 48 * 36
    const top = host.root.scrollTop
    check(top > 0, 'scroll range')
    const timings: number[] = []
    let replaced = 0
    for (let i = 0; i < warmup + count; i++) {
      const amount = i % 2 === 0 ? 2 : 1
      const before = performance.now()
      host.change(store.read(), amount)
      const elapsed = performance.now() - before
      const live = host.buttons()
      check(live.length === 100 && live[49]!.textContent === '방패 50 × ' + amount, 'quantity')
      replaced += live.filter((button, i) => i !== 49 && button !== initial[i]).length
      check(
        replaced === 0 && document.activeElement === focus && host.root.scrollTop === top,
        'identity',
      )
      if (i >= warmup) timings.push(elapsed)
    }
    samples['P0-C/' + route] = timings
    replacements[route] = replaced
  }
  // Read cost ends at delivery. Each host consumes the read snapshot and renders after the timer.
  const reads = hosts.map(() => store.read())
  let deliveries = 0
  const off = hosts.map((_, i) =>
    store.subscribe(() => {
      reads[i] = store.read()
      deliveries++
    }),
  )
  function display() {
    for (const [i, host] of hosts.entries()) {
      const snapshot = reads[i]!
      host.change(snapshot, 1)
      const index = snapshot.selected === 'shield-7' ? 6 : 11
      check(
        host.buttons()[index]!.textContent ===
          '✓ ' + (snapshot.lang === 'ko' ? '방패 ' : 'Shield ') + (index + 1) + ' × 1',
        'wrong selection or language',
      )
    }
  }
  hosts[0]!.buttons()[11]!.click()
  check(
    reads.every((s) => s.selected === 'shield-12' && s.revision === 1),
    'React selection delivery',
  )
  display()
  for (const field of ['selected', 'lang'] as const) {
    const timings: number[] = []
    for (let i = 0; i < warmup + count; i++) {
      const old = store.read()
      const next: Snapshot = { ...old, revision: old.revision + 1 }
      if (field === 'selected') next.selected = old.selected === 'shield-7' ? 'shield-12' : 'shield-7'
      else next.lang = old.lang === 'ko' ? 'en' : 'ko'
      deliveries = 0
      const before = performance.now()
      store.publish(next)
      const elapsed = performance.now() - before
      check(deliveries === 3 && reads.every((s) => s.revision === next.revision), 'revision delivery')
      if (i >= warmup) timings.push(elapsed)
      display()
    }
    samples['P0-D/' + field] = timings
  }
  off[2]!()
  const previous = store.read()
  const selected = previous.selected === 'shield-12' ? 'shield-7' : 'shield-12'
  hosts[0]!.buttons()[selected === 'shield-7' ? 6 : 11]!.click()
  check(
    reads[0]!.selected === selected && reads[1]!.selected === selected && reads[2] === previous,
    'detached observer',
  )
  for (const close of off) close()
  for (const host of hosts) host.close()
  check(store.subscribers === 0, 'subscription leak')
  return { samples, replacements, residual: store.subscribers, warmup, count }
}
Object.assign(window, { measure })
