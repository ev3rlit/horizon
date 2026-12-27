import { StrictMode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { ui } from 'everlight-engine/ui'
import { editDocument, restore } from 'everlight-engine/ui/authoring'
import { EngineFault, type Result } from 'everlight-engine/result'
import { reactProviders, ProviderView, type ReactProviderProps } from '@everlight/game-ui/react-dom'
import {
  VehicleStatus,
  type Amount,
} from '../docs/features/semantic-spatial-interface/v3/web/VehicleStatus'
import '../docs/features/semantic-spatial-interface/v3/web/layout.css'

function value<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
function check(test: unknown, message: string) {
  if (!test) throw Error(message)
}

const ref = ui.ref('fleet', 'vehicleWeb', 1)
const provider = { ...ref, target: 'react-dom', build: 'fleet-17' }
const source = ui.define({
  kind: 'widget',
  id: 'vehicleStatus',
  version: 1,
  inputs: { title: { type: 'string' }, amount: { type: 'range', unit: 'durability' } },
  outputs: { inspect: { type: 'record' } },
  body: {
    kind: 'provider',
    key: 'status',
    ref,
    requires: ['reactDom'],
    inputs: { title: ui.input('title'), amount: ui.input('amount') },
    outputs: { inspect: ui.emit('inspect', { title: ui.input('title') }) },
  },
})
const profile = { providers: [provider], capabilities: ['reactDom'] }
const lock = { ...profile, catalog: { fleet: [source] }, releases: { fleet: '1.0.0' } }
const roots = [ui.ref('fleet', 'vehicleStatus', 1)]
const saved = JSON.stringify(value(ui.pack(roots, lock)))
const restored = value(restore(JSON.parse(saved), lock))
const documentData = restored.catalog.fleet[0]
check(!saved.includes('onInspect') && !saved.includes('function'), 'implementation entered bundle')
const code = { ...source, body: { ...source.body!, inputs: { onInspect: () => {} } } }
check(!ui.pack(roots, { ...lock, catalog: { fleet: [code] } }).ok, 'serialized a function')
check(!ui.compile(documentData, {}, {}).ok, 'accepted a missing provider')
check(!ui.compile(documentData, {}, { providers: [provider] }).ok, 'accepted a missing React capability')
const documentState = value(editDocument(documentData, { profile, allowed: () => true }))
const command = {
  document: source.id,
  scope: 'definition' as const,
  commandId: 'inject',
  baseRevision: 0,
}
check(
  !documentState.apply({ ...command, path: ['body', 'hooks', 'private'], before: 0, after: 1 }).ok,
  'private hook edit',
)
check(
  !documentState.apply({
    ...command,
    path: ['body', 'inputs', 'title'],
    before: ui.input('title'),
    after: () => {},
  }).ok,
  'code edit',
)
check(documentState.read().revision === 0, 'invalid edit changed the source')

const events: unknown[] = []
let renders = 0
let current: ReactProviderProps['outputs'][string]
let retired: ReactProviderProps['outputs'][string]
function FleetProvider({ inputs, outputs }: ReactProviderProps) {
  renders++
  check(
    Object.isFrozen(inputs) && Object.isFrozen(inputs.amount) && Object.isFrozen(outputs),
    'mutable provider inputs',
  )
  check(Object.keys(inputs).sort().join(',') === 'amount,title', 'private inputs')
  check(
    Object.keys(outputs).every((name) => name === 'inspect'),
    'unadvertised outputs',
  )
  current = outputs.inspect
  const inspect = outputs.inspect
  return (
    <VehicleStatus
      title={String(inputs.title)}
      amount={inputs.amount as Amount}
      onInspect={inspect ? () => inspect() : undefined}
    />
  )
}
const registration = { ...provider, Component: FleetProvider }
for (const bad of [
  { ...registration, build: 'unapproved' },
  { ...registration, target: 'tool' },
]) {
  let rejected = false
  try {
    reactProviders(restored.providers, [bad])
  } catch {
    rejected = true
  }
  check(rejected, 'accepted wrong build or tool implementation')
}
const missing = reactProviders(restored.providers, [])
const registry = reactProviders(restored.providers, [registration])
const sample = (current: number) => ({
  title: '차량 A',
  amount: { current, max: 100, unit: 'durability' },
  privateValue: 'not-public',
})
const plan = value(ui.compile(documentData, {}, profile))
const live = value(
  value(
    plan.prepare(
      {
        inputs: sample(75),
        emit(port, args) {
          events.push({ port, args })
        },
      },
      { mode: 'sample' },
    ),
  ).commit(),
)
const root = createRoot(document.getElementById('app')!)
let granted = true
function draw(available = true) {
  flushSync(() =>
    root.render(
      <StrictMode>
        <ProviderView
          session={live}
          registry={available ? registry : missing}
          allow={(_, name) => granted && name === 'inspect'}
          unavailable={<span>실행 보류</span>}
        />
      </StrictMode>,
    ),
  )
}
draw()
Object.assign(window, {
  providerSample: {
    report: () => ({
      renders,
      events,
      subscriptions: live.inspect().subscriptions,
      requests: live.inspect().requests,
    }),
    refresh: () => draw(),
    change: () => flushSync(() => value(live.update(sample(40)))),
    grant: (next: boolean, redraw = true) => {
      granted = next
      if (redraw) draw()
    },
    capture: () => {
      retired = current
    },
    late: () => retired?.(),
    remove: () => draw(false),
    detach: () => flushSync(() => root.render(null)),
    revoke: () => flushSync(() => live.revoke()),
    close: () => {
      root.unmount()
      const remaining = live.inspect().subscriptions
      live.dispose()
      return remaining
    },
  },
})
